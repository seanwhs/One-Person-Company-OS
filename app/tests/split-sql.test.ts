// app/tests/split-sql.test.ts — the statement splitter that runs migrations.
// These four cases are the ones that actually bite in practice; they were
// written by trying to break splitSqlStatements(), which is the only honest way
// to write a splitter test.

import { describe, expect, it } from "vitest";
import { splitSqlStatements } from "../src/commands/db.js";

describe("splitSqlStatements", () => {
  it("splits plain semicolon-separated statements", () => {
    const out = splitSqlStatements("SELECT 1; SELECT 2;\n");
    expect(out).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("keeps semicolons inside single-quoted strings", () => {
    const out = splitSqlStatements(`INSERT INTO t VALUES ('a;b'); SELECT 2;`);
    expect(out).toEqual([`INSERT INTO t VALUES ('a;b')`, "SELECT 2"]);
  });

  it("keeps semicolons inside dollar-quoted function bodies and doubled quotes", () => {
    const script = [
      "CREATE FUNCTION f() RETURNS trigger AS $$",
      "BEGIN",
      "  NEW.x := 'a;';",
      "  RETURN NEW;",
      "END;",
      "$$ LANGUAGE plpgsql;",
      "SELECT 1;",
    ].join("\n");
    const out = splitSqlStatements(script);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("BEGIN");
    expect(out[0]).toContain("END;");
    expect(out[1]).toBe("SELECT 1");
    const tricky = splitSqlStatements(`SELECT 'it''s; fine'; SELECT 2;`);
    expect(tricky).toEqual([`SELECT 'it''s; fine'`, "SELECT 2"]);
  });

  it("ignores semicolons in -- line and /* block */ comments", () => {
    const out = splitSqlStatements(
      "-- a comment; not code\nSELECT 1; /* block; nope */ SELECT 2;\n",
    );
    // Comments ride along with the statement they annotate — valid SQL, and
    // what matters is that the semicolons inside them ended no statement.
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("SELECT 1");
    expect(out[1]).toBe("/* block; nope */ SELECT 2");
  });

  it("drops blank fragments and whitespace-only tails", () => {
    expect(splitSqlStatements("  ;  ;  ")).toEqual([]);
  });
});
