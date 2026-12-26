import * as React from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { CommandPalette } from '@/components/blocks/CommandPalette';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { progressActions } from '@/lib/progress';

const Home = React.lazy(() => import('@/pages/HomePage'));
const BooksPage = React.lazy(() => import('@/pages/BooksPage'));
const BookReaderPage = React.lazy(() => import('@/pages/BookReaderPage'));
const TutorialsPage = React.lazy(() => import('@/pages/TutorialsPage'));
const TutorialReaderPage = React.lazy(() => import('@/pages/TutorialReaderPage'));
const WorkbookPage = React.lazy(() => import('@/pages/WorkbookPage'));
const LibraryPage = React.lazy(() => import('@/pages/LibraryPage'));
const UploadPage = React.lazy(() => import('@/pages/UploadPage'));
const AboutPage = React.lazy(() => import('@/pages/AboutPage'));
const SearchPage = React.lazy(() => import('@/pages/SearchPage'));
// The 3D scene is the heaviest chunk: it is only ever loaded when the reader asks for it.
const SimPage = React.lazy(() => import('@/features/sim/SimPage'));

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error('[lumen-portal] render error', error);
  }

  override render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-lg rounded-lg border bg-card p-6 text-center shadow-paper">
        <h2 className="display text-xl">This page hit a wall</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {this.state.error.message}. The rest of the portal is static — reload, or go home and pick another chapter.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => this.setState({ error: null })}>Try again</Button>
          <Button variant="outline" asChild>
            <Link to="/">Back to the landing page</Link>
          </Button>
        </div>
      </div>
    );
  }
}

function PageFallback() {
  return (
    <div className="space-y-4 py-8" aria-busy="true" aria-live="polite">
      <div className="h-8 w-2/5 animate-pulse rounded bg-muted" />
      <div className="h-4 w-3/5 animate-pulse rounded bg-muted/70" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="h-40 animate-pulse rounded-lg bg-muted/60" />
        <div className="h-40 animate-pulse rounded-lg bg-muted/40" />
      </div>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  React.useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

export default function App() {
  const [palette, setPalette] = React.useState(false);

  React.useEffect(() => {
    progressActions.markSeen();
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <TooltipProvider delayDuration={200}>
      <ScrollToTop />
      <AppShell onOpenSearch={() => setPalette(true)}>
        <ErrorBoundary>
          <React.Suspense fallback={<PageFallback />}>
            <Routes>
              <Route index element={<Home />} />
              <Route path="books" element={<BooksPage />} />
              <Route path="books/:bookId" element={<BookReaderPage />} />
              <Route path="tutorials" element={<TutorialsPage />} />
              <Route path="tutorials/:partId" element={<TutorialReaderPage />} />
              <Route path="workbook" element={<WorkbookPage />} />
              <Route path="sim" element={<SimPage />} />
              <Route path="library" element={<LibraryPage />} />
              <Route path="upload" element={<UploadPage />} />
              <Route path="about" element={<AboutPage />} />
              <Route path="search" element={<SearchPage />} />
              <Route
                path="*"
                element={
                  <div className="py-16 text-center">
                    <p className="display text-5xl">404</p>
                    <p className="mt-2 text-muted-foreground">
                      No such page. <Link to="/" className="font-semibold text-primary underline">Back to the shophouse</Link>
                    </p>
                  </div>
                }
              />
            </Routes>
          </React.Suspense>
        </ErrorBoundary>
      </AppShell>
      <CommandPalette open={palette} onOpenChange={setPalette} />
    </TooltipProvider>
  );
}
