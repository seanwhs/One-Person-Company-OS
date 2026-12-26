import * as React from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { AdaptiveDpr, ContactShadows, Float, Html, OrbitControls, RoundedBox, useProgress } from '@react-three/drei';
import * as THREE from 'three';
import type { RoleKey } from '@/types/contracts';
import { SIM_TUNING, type SimWorkItem } from '@/lib/sim/contracts';
import { ITEM_VISUAL_META, ITEM_VISUAL_ORDER, LANDMARKS, STATION_LAYOUT, itemVisual, type GridState, type ItemVisual } from '@/lib/sim/data';
import { cn } from '@/lib/cn';
import type { SimStore } from './useSim';

/**
 * The floor. An isometric orthographic camera over a shophouse plan: six station platforms along
 * the counter, the intake chute at the street door, the gate arch the cubes must pass under, the
 * dead-letter shelf, the locked red-button room and the Lumen Board.
 *
 * Performance contract, all of it deliberate:
 *  - The scene does not re-render per tick. Everything dynamic reads `store.getState()` inside
 *    `useFrame` and writes matrices on a FIXED pool of meshes, so a tick costs a handful of
 *    matrix writes and zero allocations.
 *  - Cubes: pooled meshes sharing geometry per state shape and one material per state (state drives
 *    emissive colour). Burst depth: one InstancedMesh, matrices rewritten only when the count moves.
 *  - `frameloop="demand"` while paused: a paused floor burns no GPU, and a store subscription
 *    invalidates a single frame whenever the player acts.
 *  - Geometry and materials only — no external 3D assets, so the page works offline.
 */

const POOL_SIZE = 44;
const ROLES: RoleKey[] = ['architect', 'builder', 'critic', 'gatekeeper', 'librarian', 'scribe'];
const BURST_MAX = 620;
const BG = '#141d26';

const STATION_COLOR: Record<RoleKey, string> = {
  architect: '#C4552B',
  builder: '#2D5D8E',
  critic: '#5B3A6B',
  gatekeeper: '#186A5E',
  librarian: '#C8912A',
  scribe: '#1F2937',
};

interface Sprite {
  mesh: THREE.Mesh | null;
  itemId: string;
  visual: ItemVisual | null;
  x: number;
  y: number;
  z: number;
  spin: number;
  pop: number;
  placed: boolean;
}

function slotFor(id: string, count: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h) % Math.max(1, count);
}

/** Where a cube belongs this tick. Deterministic, so two runs draw the same floor. */
function targetFor(item: SimWorkItem): { x: number; y: number; z: number } {
  const visual = itemVisual(item);
  const s = slotFor(item.id, 6);
  if (visual === 'dead_letter') return { x: LANDMARKS.deadLetter.pos[0] - 0.9 + (s % 3) * 0.9, y: 0.75, z: LANDMARKS.deadLetter.pos[1] - 0.5 + Math.floor(s / 3) * 0.9 };
  if (visual === 'approval') return { x: LANDMARKS.redRoom.pos[0] - 0.8 + (s % 2) * 1.6, y: 1.05, z: LANDMARKS.redRoom.pos[1] - 0.4 + Math.floor(s / 2) * 0.9 };
  if (item.stage === 'deliver' || visual === 'delivered') return { x: LANDMARKS.board.pos[0] - 1.4 + (s % 4) * 0.9, y: item.stage === 'done' ? 1.5 : 0.6, z: LANDMARKS.board.pos[1] + (item.stage === 'done' ? 0.3 : 1.6) };
  if (item.stage === 'intake') return { x: LANDMARKS.intake.pos[0] + 1.6 + (s % 3) * 0.7, y: 0.55, z: LANDMARKS.intake.pos[1] - 0.6 + Math.floor(s / 3) * 0.8 };
  if (item.stage === 'gate') return { x: LANDMARKS.gateArch.pos[0] - 1.1 + (s % 3) * 1.1, y: 0.62, z: LANDMARKS.gateArch.pos[1] + 0.9 };
  if (item.stage === 'blocked') return { x: STATION_LAYOUT.gatekeeper.pos[0] - 1.5 + (s % 3) * 1.5, y: 1.35, z: STATION_LAYOUT.gatekeeper.pos[1] + 2.3 + Math.floor(s / 3) * 0.8 };
  const role: RoleKey = item.heldBy ?? (item.stage === 'critique' ? 'critic' : 'builder');
  const pos = STATION_LAYOUT[role]?.pos ?? STATION_LAYOUT.builder.pos;
  return { x: pos[0] - 1.1 + (s % 3) * 1.1, y: 0.75, z: pos[1] + 1.6 + Math.floor(s / 3) * 0.9 };
}

interface Palette {
  geo: Record<'box' | 'flat' | 'octa' | 'tetra' | 'ring', THREE.BufferGeometry>;
  materials: Record<ItemVisual, THREE.MeshStandardMaterial>;
}

function buildPalette(): Palette {
  const materials = {} as Record<ItemVisual, THREE.MeshStandardMaterial>;
  for (const key of ITEM_VISUAL_ORDER) {
    const meta = ITEM_VISUAL_META[key];
    materials[key] = new THREE.MeshStandardMaterial({
      color: new THREE.Color(meta.color),
      emissive: new THREE.Color(meta.color),
      emissiveIntensity: key === 'delivered' ? 0.9 : key === 'blocked' ? 0.75 : 0.42,
      roughness: 0.34,
      metalness: 0.14,
    });
  }
  return {
    geo: {
      box: new THREE.BoxGeometry(0.68, 0.68, 0.68),
      flat: new THREE.BoxGeometry(0.86, 0.22, 0.86),
      octa: new THREE.OctahedronGeometry(0.52),
      tetra: new THREE.TetrahedronGeometry(0.56),
      ring: new THREE.TorusGeometry(0.44, 0.14, 8, 22),
    },
    materials,
  };
}

function visualGeometry(palette: Palette, visual: ItemVisual): THREE.BufferGeometry {
  switch (ITEM_VISUAL_META[visual].shape) {
    case 'octa':
      return palette.geo.octa;
    case 'tetra':
      return palette.geo.tetra;
    case 'rings':
      return palette.geo.ring;
    case 'flat':
      return palette.geo.flat;
    default:
      return palette.geo.box;
  }
}

/* ------------------------------------------------------------------ */
/* set dressing                                                        */
/* ------------------------------------------------------------------ */

function StationPlatform({ role, selected, onSelect }: { role: RoleKey; selected: boolean; onSelect(): void }) {
  const layout = STATION_LAYOUT[role];
  const color = STATION_COLOR[role];
  return (
    <group position={[layout.pos[0], 0, layout.pos[1]]}>
      <RoundedBox args={[layout.size[0], 0.44, layout.size[1]]} radius={0.1} smoothness={2} position={[0, 0.22, 0.6]} onClick={(e) => { e.stopPropagation(); onSelect(); }}>
        <meshStandardMaterial color="#223140" roughness={0.74} metalness={0.06} />
      </RoundedBox>
      <mesh position={[0, 0.45, 0.6]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[layout.size[0] - 0.55, layout.size[1] - 0.55]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={selected ? 0.9 : 0.24} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.9, -0.55]} onClick={(e) => { e.stopPropagation(); onSelect(); }}>
        <boxGeometry args={[layout.size[0] - 1.2, 0.56, 0.44]} />
        <meshStandardMaterial color={selected ? '#F4EADB' : '#2e3f4f'} emissive={color} emissiveIntensity={selected ? 0.55 : 0.12} roughness={0.6} />
      </mesh>
      {/* the station's name lives in the numbered DOM overlay: fewer portals, crisper chips, and it is a real button */}
    </group>
  );
}

function Landmark({ pos, label, detail, color, children }: { pos: readonly [number, number]; label: string; detail?: string; color: string; children?: React.ReactNode }) {
  return (
    <group position={[pos[0], 0, pos[1]]}>
      {children}
      <Html position={[0, 1.62, 0]} center pointerEvents="none" zIndexRange={[20, 0]}>
        <div title={detail ?? label} className="whitespace-nowrap rounded border border-dashed px-1 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]" style={{ borderColor: color, color, background: 'rgba(13,22,32,.72)' }}>
          {label}
        </div>
      </Html>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* dynamic layers                                                      */
/* ------------------------------------------------------------------ */

function BurstCloud({ store }: { store: SimStore }) {
  const meshRef = React.useRef<THREE.InstancedMesh>(null);
  const written = React.useRef(-1);
  const tint = React.useRef('');
  const dummy = React.useMemo(() => new THREE.Object3D(), []);
  const geo = React.useMemo(() => new THREE.BoxGeometry(0.3, 0.3, 0.3), []);
  const mat = React.useMemo(() => new THREE.MeshStandardMaterial({ color: '#186A5E', emissive: '#186A5E', emissiveIntensity: 0.32, roughness: 0.55 }), []);

  React.useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const st: GridState = store.getState();
    const depth = st.telemetry.queueDepth;
    const count = Math.max(0, Math.min(BURST_MAX, Math.round(depth / 14)));
    mesh.visible = count > 0;
    if (count !== written.current) {
      const origin = LANDMARKS.intake.pos;
      for (let i = 0; i < count; i += 1) {
        const col = i % 31;
        dummy.position.set(origin[0] + 2.2 + (col % 15) * 0.44, 0.34, origin[1] + 3.4 - Math.floor(i / 15) * 0.44);
        dummy.rotation.set(0, (i % 7) * 0.14, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      written.current = count;
    }
    const over = depth > SIM_TUNING.depthShedLimit;
    const next = over ? (st.telemetry.shutter ? '#186A5E' : '#C4552B') : depth > SIM_TUNING.depthShedLimit * 0.5 ? '#C8912A' : '#186A5E';
    if (tint.current !== next) {
      mat.color.set(next);
      mat.emissive.set(next);
      tint.current = next;
    }
  });

  return <instancedMesh ref={meshRef} args={[geo, mat, BURST_MAX]} frustumCulled={false} />;
}

function Cubes({ store, palette, selectedId, onSelect }: { store: SimStore; palette: Palette; selectedId: string | null; onSelect(id: string | null): void }) {
  const pool = React.useMemo<Sprite[]>(
    () => Array.from({ length: POOL_SIZE }, () => ({ mesh: null, itemId: '', visual: null, x: 0, y: 0, z: 0, spin: 0, pop: 0, placed: false })),
    [],
  );
  const nodes = React.useRef<(THREE.Mesh | null)[]>([]);
  const focusRef = React.useRef<string | null>(selectedId);
  focusRef.current = selectedId;

  React.useEffect(() => {
    pool.forEach((sprite, i) => {
      sprite.mesh = nodes.current[i] ?? null;
    });
  }, [pool]);

  useFrame((_, delta) => {
    const st = store.getState();
    const live = st.items.filter((i) => i.stage !== 'done');
    const shipped = st.items.filter((i) => i.stage === 'done');
    const visible: SimWorkItem[] = [];
    for (let i = 0; i < live.length && visible.length < POOL_SIZE - 6; i += 1) visible.push(live[i] as SimWorkItem);
    for (let i = 0; i < shipped.length && visible.length < POOL_SIZE; i += 1) visible.push(shipped[i] as SimWorkItem);
    const k = Math.min(1, delta * 4.4);
    const t = st.tick;
    for (let i = 0; i < pool.length; i += 1) {
      const sprite = pool[i] as Sprite;
      const mesh = sprite.mesh;
      if (!mesh) continue;
      const item = visible[i];
      if (!item) {
        if (mesh.visible) mesh.visible = false;
        sprite.itemId = '';
        sprite.visual = null;
        sprite.placed = false;
        continue;
      }
      if (!mesh.visible) mesh.visible = true;
      const visual = itemVisual(item);
      if (sprite.itemId !== item.id) {
        sprite.itemId = item.id;
        sprite.pop = 1;
        sprite.placed = false;
      }
      if (sprite.visual !== visual) {
        sprite.visual = visual;
        mesh.geometry = visualGeometry(palette, visual);
        mesh.material = palette.materials[visual];
        sprite.pop = Math.max(sprite.pop, 0.85);
      }
      const goal = targetFor(item);
      if (!sprite.placed) {
        sprite.x = goal.x;
        sprite.y = goal.y + 1.6;
        sprite.z = goal.z;
        sprite.placed = true;
      }
      sprite.x += (goal.x - sprite.x) * k;
      sprite.y += (goal.y - sprite.y) * k;
      sprite.z += (goal.z - sprite.z) * k;
      const bob = visual === 'blocked' || visual === 'approval' ? Math.sin(t * 0.6 + i) * 0.09 : 0;
      sprite.spin += delta * (visual === 'building' || visual === 'reviewing' ? 1.7 : 0.35);
      sprite.pop = Math.max(0, sprite.pop - delta * 2.4);
      const focus = item.id === focusRef.current;
      mesh.position.set(sprite.x, sprite.y + bob, sprite.z);
      mesh.rotation.set(visual === 'approval' ? Math.PI / 2 : Math.sin(sprite.spin) * 0.18, sprite.spin, 0);
      mesh.scale.setScalar((focus ? 1.4 : 1) + sprite.pop * 0.55);
    }
  });

  return (
    <group>
      {pool.map((_, i) => (
        <mesh
          key={i}
          ref={(node) => {
            nodes.current[i] = node;
          }}
          visible={false}
          geometry={palette.geo.box}
          material={palette.materials.queued}
                    onClick={(event) => {
            event.stopPropagation();
            const sprite = pool[i];
            if (sprite) onSelect(sprite.itemId || null);
          }}
          onPointerOver={(event) => {
            event.stopPropagation();
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            document.body.style.cursor = '';
          }}
        />
      ))}
    </group>
  );
}

function SelectedHalo({ store, itemId }: { store: SimStore; itemId: string | null }) {
  const ref = React.useRef<THREE.Mesh>(null);
  useFrame((three) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (!itemId) {
      mesh.visible = false;
      return;
    }
    const item = store.getState().items.find((i) => i.id === itemId);
    if (!item) {
      mesh.visible = false;
      return;
    }
    const goal = targetFor(item);
    mesh.visible = true;
    mesh.position.set(goal.x, 0.14, goal.z);
    mesh.scale.setScalar(1 + Math.sin(three.clock.elapsedTime * 3.2) * 0.08);
  });
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
      <ringGeometry args={[0.58, 0.82, 30]} />
      <meshBasicMaterial color="#F4EADB" transparent opacity={0.8} side={THREE.DoubleSide} />
    </mesh>
  );
}

/**
 * Isometric ortho framing. An orthographic zoom is pixels per world unit, so a fixed number either
 * clips the floor inside a narrow panel or shrinks it inside a wide one. FitZoom projects the eight
 * corners of the floor volume with the live camera and picks the zoom that keeps all of them inside
 * the canvas at ~88% — then the clamped OrbitControls zoom starts from that.
 */
function FitZoom({ root, width = 26, depth = 19, height = 3 }: { root: React.RefObject<THREE.Group | null>; width?: number; depth?: number; height?: number }) {
  const size = useThree((s) => s.size);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  React.useLayoutEffect(() => {
    const cam = camera as THREE.OrthographicCamera;
    if (!cam.isOrthographicCamera || size.width === 0 || size.height === 0) return;
    camera.updateMatrixWorld();
    const v = new THREE.Vector3();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (const sy of [0, height]) {
          v.set((sx * width) / 2, sy, (sz * depth) / 2).project(camera);
          minX = Math.min(minX, v.x);
          maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y);
          maxY = Math.max(maxY, v.y);
        }
      }
    }
    const spanX = Math.max(0.001, maxX - minX);
    const spanY = Math.max(0.001, maxY - minY);
    const zoom = Math.max(6, Math.min(120, Math.min((cam.zoom * 1.9) / spanX, (cam.zoom * 1.9) / spanY)));
    cam.zoom = zoom;
    cam.updateProjectionMatrix();
    // centre the projected bounding box on the panel: the plan is not symmetric (chute left,
    // shelf right), so translate the whole floor along the camera's own axes.
    const node = root.current;
    if (node) {
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      const halfX = size.width / (2 * zoom);
      const halfY = size.height / (2 * zoom);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      node.position.set(0, 0, 0).addScaledVector(right, -centerX * halfX).addScaledVector(up, -centerY * halfY);
    }
    invalidate();
  }, [camera, size, invalidate, root, width, depth, height]);
  return null;
}

/** Keeps a paused (demand-rendered) floor responsive to clicks and camera moves. */
function DemandSync({ store, running }: { store: SimStore; running: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  React.useEffect(() => {
    const timers = [24, 90, 240, 600, 1200].map((ms) => window.setTimeout(() => invalidate(), ms));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [invalidate, size.width, size.height, running]);
  React.useEffect(() => {
    if (running) return;
    return store.subscribe(() => invalidate());
  }, [store, running, invalidate]);
  return null;
}

function BoardReadout({ store }: { store: SimStore }) {
  const snap = React.useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return (
    <div className="w-32 rounded border border-ochre/60 bg-[#0d1620]/90 px-2 py-1.5 text-center font-mono text-[10px] leading-tight text-shophouse-cream">
      <div className="text-[9px] uppercase tracking-[0.14em] text-shophouse-ochre">outcomes</div>
      <div className="text-base font-bold tabular-nums">{snap.telemetry.delivered}</div>
      <div className="mt-0.5 text-[9px] text-white/60">
        depth {snap.telemetry.queueDepth} · {snap.telemetry.breaker.replace('_', '-')}
      </div>
    </div>
  );
}

function Floor({ store, running, selectedItemId, selectedStation, onSelectItem, onSelectStation }: GridProps): React.JSX.Element {
  const palette = React.useMemo(() => buildPalette(), []);
  const rootRef = React.useRef<THREE.Group>(null);
  React.useEffect(
    () => () => {
      for (const g of Object.values(palette.geo)) g.dispose();
      for (const m of Object.values(palette.materials)) m.dispose();
    },
    [palette],
  );
  return (
    <>
      <color attach="background" args={[BG]} />
      <fog attach="fog" args={[BG, 34, 78]} />
      <group ref={rootRef}>
      <hemisphereLight args={['#F7D9A8', '#0e1720', 0.65]} />
      <ambientLight intensity={0.32} color="#cfe3dd" />
      <directionalLight position={[10, 16, 8]} intensity={1.2} color="#FFE2B0" />
      <pointLight position={[-12, 4, -3]} intensity={22} distance={18} color="#186A5E" />
      <pointLight position={[12, 3.6, 6]} intensity={16} distance={18} color="#C4552B" />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} onClick={() => onSelectStation(null)}>
        <planeGeometry args={[26, 19]} />
        <meshStandardMaterial color="#1b2836" roughness={0.88} metalness={0.04} />
      </mesh>
      <gridHelper args={[26, 26, '#2d4253', '#223140']} position={[0, 0.015, 0]} />
      <ContactShadows position={[0, 0.03, 0]} opacity={0.44} scale={30} blur={2.4} far={8} resolution={384} color="#04090e" frames={1} />

      {ROLES.map((role) => (
        <StationPlatform key={role} role={role} selected={selectedStation === role} onSelect={() => onSelectStation(role)} />
      ))}

      <Landmark pos={LANDMARKS.intake.pos} label="in" detail="Intake chute — work arrives here" color="#C8912A">
        <mesh position={[0, 0.5, 0]}>
          <boxGeometry args={[1.8, 1, 3.2]} />
          <meshStandardMaterial color="#243545" roughness={0.62} metalness={0.1} />
        </mesh>
        <mesh position={[0.5, 1.12, 0]} rotation={[0, 0, -0.4]}>
          <boxGeometry args={[1.6, 0.14, 2.5]} />
          <meshStandardMaterial color="#C8912A" emissive="#C8912A" emissiveIntensity={0.45} />
        </mesh>
      </Landmark>

      <Landmark pos={LANDMARKS.gateArch.pos} label="gate" detail="The gate — six checks, in order, blocking" color="#2b8f7f">
        <mesh position={[-1.6, 0.95, 0]}>
          <boxGeometry args={[0.36, 1.9, 0.36]} />
          <meshStandardMaterial color="#186A5E" emissive="#186A5E" emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[1.6, 0.95, 0]}>
          <boxGeometry args={[0.36, 1.9, 0.36]} />
          <meshStandardMaterial color="#186A5E" emissive="#186A5E" emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 1.95, 0]}>
          <boxGeometry args={[3.7, 0.32, 0.44]} />
          <meshStandardMaterial color="#2b8f7f" emissive="#2b8f7f" emissiveIntensity={0.6} />
        </mesh>
      </Landmark>

      <Landmark pos={LANDMARKS.deadLetter.pos} label="dlq" detail="Dead-letter shelf — review the same day past 25" color="#8FA0AE">
        <mesh position={[0, 0.45, 0]}>
          <boxGeometry args={[2.8, 0.9, 2.3]} />
          <meshStandardMaterial color="#33424f" roughness={0.8} />
        </mesh>
        <mesh position={[0, 0.92, 0]}>
          <boxGeometry args={[2.5, 0.09, 2]} />
          <meshStandardMaterial color="#7C8B99" emissive="#7C8B99" emissiveIntensity={0.32} />
        </mesh>
      </Landmark>

      <Landmark pos={LANDMARKS.redRoom.pos} label="red" detail="Red-button room — send / delete / pay, human only" color="#C4552B">
        <Float speed={1.3} floatIntensity={0.3} rotationIntensity={0.1}>
          <mesh position={[0, 0.85, 0]}>
            <boxGeometry args={[3.3, 1.7, 2.4]} />
            <meshStandardMaterial color="#C4552B" transparent opacity={0.17} roughness={0.12} metalness={0.15} />
          </mesh>
        </Float>
        <mesh position={[0, 0.44, 0]}>
          <boxGeometry args={[2.7, 0.52, 1.9]} />
          <meshStandardMaterial color="#2a1b18" roughness={0.62} />
        </mesh>
        <mesh position={[0, 0.82, 0]}>
          <cylinderGeometry args={[0.35, 0.44, 0.26, 22]} />
          <meshStandardMaterial color="#e23b2e" emissive="#e23b2e" emissiveIntensity={0.8} />
        </mesh>
        <mesh position={[0, 0.64, 0]}>
          <cylinderGeometry args={[0.58, 0.62, 0.09, 24]} />
          <meshStandardMaterial color="#3d2a24" metalness={0.45} roughness={0.5} />
        </mesh>
      </Landmark>

      <Landmark pos={LANDMARKS.board.pos} label="board" detail="Lumen Board — outcomes shipped" color="#E0B257">
        <mesh position={[0, 1.35, 0]}>
          <boxGeometry args={[3.6, 2.5, 0.24]} />
          <meshStandardMaterial color="#0f1a22" emissive="#E0B257" emissiveIntensity={0.16} roughness={0.4} />
        </mesh>
        <mesh position={[0, 1.35, 0.14]}>
          <planeGeometry args={[3.1, 2.1]} />
          <meshBasicMaterial color="#E0B257" transparent opacity={0.12} />
        </mesh>
        <Html position={[0, 1.35, 0.22]} center pointerEvents="none" zIndexRange={[18, 0]}>
          <BoardReadout store={store} />
        </Html>
      </Landmark>

      <BurstCloud store={store} />
      <Cubes store={store} palette={palette} selectedId={selectedItemId} onSelect={onSelectItem} />
      <SelectedHalo store={store} itemId={selectedItemId} />
      <DemandSync store={store} running={running} />
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.12}
        rotateSpeed={0.5}
        zoomSpeed={0.7}
        minZoom={7}
        maxZoom={120}
        minPolarAngle={0.5}
        maxPolarAngle={1.1}
        minAzimuthAngle={-0.85}
        maxAzimuthAngle={0.85}
        target={[0, 0.5, 0]}
      />
      </group>
      <FitZoom root={rootRef} />
      <AdaptiveDpr pixelated />
    </>
  );
}

export interface GridProps {
  store: SimStore;
  running: boolean;
  selectedItemId: string | null;
  selectedStation: RoleKey | null;
  onSelectItem(id: string | null): void;
  onSelectStation(role: RoleKey | null): void;
}

function CanvasLoader() {
  const { active, progress } = useProgress();
  if (!active) return null;
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#141d26] font-mono text-xs text-shophouse-cream/80">
      building the floor… {Math.round(progress)}%
    </div>
  );
}

function StationIndex({ store, selectedStation, onSelectStation }: { store: SimStore; selectedStation: RoleKey | null; onSelectStation(role: RoleKey | null): void }) {
  const stations = React.useSyncExternalStore(store.subscribe, () => store.getState().stations, () => store.getState().stations);
  return (
    <div className="absolute left-2 top-2 z-10 flex flex-col gap-1">
      {ROLES.map((role, i) => {
        const station = stations.find((s) => s.role === role);
        return (
          <button
            key={role}
            type="button"
            onClick={() => onSelectStation(role)}
            aria-label={`Inspect the ${station?.label ?? role} station`}
            className={cn(
              'inline-flex items-center gap-1.5 rounded border bg-[#0d1620]/85 px-1.5 py-0.5 text-left font-mono text-[9px] uppercase tracking-[0.1em] transition-colors hover:bg-[#16232f]',
              selectedStation === role ? 'border-white/70 text-white' : 'border-white/15 text-white/70',
            )}
          >
            <span className="tabular-nums text-white/45">{i + 1}</span>
            <span className="inline-block size-2 rounded-full" style={{ background: STATION_COLOR[role] }} aria-hidden />
            {station?.label ?? role}
            <span className="text-white/40">{station ? `·${station.rope.replace('rope:', '')}` : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

function GridImpl(props: GridProps): React.JSX.Element {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg border border-white/10 bg-[#141d26]">
      <CanvasLoader />
      <Canvas
        dpr={[1, 1.5]}
        orthographic
        frameloop={props.running ? 'always' : 'demand'}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        camera={{ position: [15, 14, 15], zoom: 16, near: -80, far: 200 }}
      >
        <React.Suspense fallback={null}>
          <Floor {...props} />
        </React.Suspense>
      </Canvas>
      <StationIndex store={props.store} selectedStation={props.selectedStation} onSelectStation={props.onSelectStation} />
      <div className="pointer-events-none absolute bottom-2 left-2 z-10 flex max-w-[95%] flex-wrap gap-x-3 gap-y-1 rounded border border-white/10 bg-[#0d1620]/85 px-2 py-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-white/70">
        {ITEM_VISUAL_ORDER.map((key) => (
          <span key={key} className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-[2px]" style={{ background: ITEM_VISUAL_META[key].color }} aria-hidden />
            <span>
              {ITEM_VISUAL_META[key].icon} {ITEM_VISUAL_META[key].label}
            </span>
          </span>
        ))}
      </div>
      {!props.running && (
        <div className="pointer-events-none absolute right-2 top-2 z-10 rounded border border-ochre/50 bg-[#0d1620]/85 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-shophouse-ochre">
          paused · state frozen, nothing lost
        </div>
      )}
    </div>
  );
}

/** Memoised: ticks mutate the store, not React. The canvas subtree only re-renders on selection changes. */
export const Grid = React.memo(GridImpl);
