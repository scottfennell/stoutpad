import { describe, expect, it } from "vitest";
import {
  buildNoteTree,
  moveSiblingOrder,
  NoteMutationError,
  ORDER_STEP,
  planReorderNotes,
  reorderNotes,
  setNoteOrder,
  type NoteContentFile,
  type NoteMutation,
  type NoteNode,
} from "./index.js";

/** A note file with content, the input shape the reorder planner takes. */
function note(path: string, content = "# Note\n"): NoteContentFile {
  return { path, content };
}

/** Find a descendant by its tree path. */
function find(node: NoteNode, path: string): NoteNode | undefined {
  if (node.path === path) return node;
  for (const child of node.children) {
    const hit = find(child, path);
    if (hit) return hit;
  }
  return undefined;
}

describe("setNoteOrder", () => {
  it("adds an order frontmatter key to a note that has none", () => {
    const markdown = setNoteOrder("# Ideas\n\nSome text.\n", 10);

    expect(markdown.startsWith("---\n")).toBe(true);
    expect(markdown).toContain("order: 10");
    expect(markdown).toContain("# Ideas");
  });

  it("leaves the note byte-identical when the order already matches", () => {
    const markdown = setNoteOrder("---\norder: 10\n---\n\n# Ideas\n", 10);

    expect(markdown).toBe("---\norder: 10\n---\n\n# Ideas\n");
  });

  it("replaces an existing order value", () => {
    const markdown = setNoteOrder("---\norder: 10\n---\n\n# Ideas\n", 20);

    expect(markdown).toContain("order: 20");
    expect(markdown).not.toContain("order: 10");
  });

  it("keeps the other frontmatter keys and the note body intact", () => {
    const markdown = setNoteOrder(
      "---\ntitle: My Ideas\ntags: [a, b]\n---\n\n# Ideas\n\nBody text.\n",
      30,
    );

    expect(markdown).toContain("title: My Ideas");
    expect(markdown).toContain("tags: [a, b]");
    expect(markdown).toContain("order: 30");
    expect(markdown).toContain("Body text.");
  });
});

describe("note tree ordering", () => {
  it("keeps the alphabetical fallback when no note carries an order", () => {
    const root = buildNoteTree([
      { path: "beta.md" },
      { path: "alpha.md" },
      { path: "gamma.md" },
    ]);

    expect(root.children.map((child) => child.path)).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
  });

  it("sorts siblings by their explicit order, ahead of unordered ones", () => {
    const root = buildNoteTree([
      { path: "alpha.md" },
      { path: "beta.md", order: 20 },
      { path: "gamma.md", order: 10 },
      { path: "delta.md" },
    ]);

    expect(root.children.map((child) => child.path)).toEqual([
      "gamma",
      "beta",
      "alpha",
      "delta",
    ]);
  });

  it("falls back to title then path for siblings sharing an order", () => {
    const root = buildNoteTree([
      { path: "beta.md", order: 10 },
      { path: "alpha.md", order: 10 },
    ]);

    expect(root.children.map((child) => child.path)).toEqual(["alpha", "beta"]);
  });
});

describe("planReorderNotes", () => {
  const workspace = [
    note("_index.md", "---\ntitle: Home\n---\n\n# Home\n"),
    note("alpha.md", "# Alpha\n"),
    note("beta.md", "# Beta\n"),
    note("gamma.md", "# Gamma\n"),
  ];

  it("plans one in-place rewrite per sibling, numbered in the new order", () => {
    const plan = planReorderNotes(workspace, "", ["gamma", "alpha", "beta"]);

    expect(plan.moves).toEqual([]);
    expect(plan.creates).toEqual([]);
    expect(plan.removes).toEqual([]);
    expect(plan.updates.map((update) => update.path)).toEqual([
      "gamma.md",
      "alpha.md",
      "beta.md",
    ]);
    expect(plan.updates.map((update) => update.content)).toEqual([
      expect.stringContaining("order: 10"),
      expect.stringContaining("order: 20"),
      expect.stringContaining("order: 30"),
    ]);
  });

  it("numbers the siblings with the documented step", () => {
    const plan = planReorderNotes(workspace, "", ["alpha", "beta", "gamma"]);

    expect(plan.updates[0].content).toContain(`order: ${ORDER_STEP}`);
  });

  it("keeps each note's body and title while stamping the order", () => {
    const plan = planReorderNotes(workspace, "", ["beta", "alpha", "gamma"]);

    const beta = plan.updates.find((update) => update.path === "beta.md");
    expect(beta?.content).toContain("# Beta");
    expect(beta?.content).toContain("order: 10");
  });

  it("rejects a parent that does not exist", () => {
    expect(() =>
      planReorderNotes(workspace, "nope", ["alpha"]),
    ).toThrow(NoteMutationError);
  });

  it("rejects a list with duplicates", () => {
    expect(() =>
      planReorderNotes(workspace, "", ["alpha", "alpha", "beta", "gamma"]),
    ).toThrow(/duplicate/i);
  });

  it("rejects a note that is not a child of the parent", () => {
    expect(() =>
      planReorderNotes(workspace, "", ["alpha", "beta", "stranger"]),
    ).toThrow(/not a child/i);
  });

  it("rejects a partial list of the parent's children", () => {
    expect(() => planReorderNotes(workspace, "", ["alpha"])).toThrow(
      /every child/i,
    );
  });

  it("skips an implied parent that has no backing file", () => {
    const withFolder = [
      note("_index.md", "# Home\n"),
      note("projects/one.md", "# One\n"),
      note("projects/two.md", "# Two\n"),
    ];

    // The children are addressed by their tree identity ("projects/one").
    const plan = planReorderNotes(withFolder, "projects", [
      "projects/two",
      "projects/one",
    ]);

    expect(plan.updates.map((update) => update.path)).toEqual([
      "projects/two.md",
      "projects/one.md",
    ]);
  });
});

describe("reorderNotes", () => {
  it("writes the whole sibling group as a single commit", async () => {
    const commits: NoteMutation[] = [];
    const engine = {
      listNoteFiles: async () => [
        { path: "_index.md" },
        { path: "alpha.md" },
        { path: "beta.md" },
      ],
      readNoteFile: async (path: string) =>
        path === "_index.md" ? "# Home\n" : `# ${path}\n`,
      applyNoteMutation: async (mutation: NoteMutation) => {
        commits.push(mutation);
      },
    };

    const response = await reorderNotes(engine, "", ["beta", "alpha"]);

    expect(commits).toHaveLength(1);
    expect(commits[0].updates.map((update) => update.path)).toEqual([
      "beta.md",
      "alpha.md",
    ]);
    expect(response).toEqual({ parent: "", order: ["beta", "alpha"] });
  });

  it("leaves a note whose order already matches byte-identical", async () => {
    const commits: NoteMutation[] = [];
    const engine = {
      listNoteFiles: async () => [{ path: "alpha.md" }],
      readNoteFile: async () => "---\norder: 10\n---\n\n# Alpha\n",
      applyNoteMutation: async (mutation: NoteMutation) => {
        commits.push(mutation);
      },
    };

    await reorderNotes(engine, "", ["alpha"]);

    expect(commits[0].updates[0].content).toBe(
      "---\norder: 10\n---\n\n# Alpha\n",
    );
  });
});

describe("moveSiblingOrder", () => {
  const siblings = ["alpha", "beta", "gamma"];

  it("moves a note one slot down", () => {
    expect(moveSiblingOrder(siblings, "alpha", "down")).toEqual([
      "beta",
      "alpha",
      "gamma",
    ]);
  });

  it("moves a note one slot up", () => {
    expect(moveSiblingOrder(siblings, "gamma", "up")).toEqual([
      "alpha",
      "gamma",
      "beta",
    ]);
  });

  it("returns null at the ends of the list", () => {
    expect(moveSiblingOrder(siblings, "alpha", "up")).toBeNull();
    expect(moveSiblingOrder(siblings, "gamma", "down")).toBeNull();
  });

  it("returns null for an unknown note", () => {
    expect(moveSiblingOrder(siblings, "nope", "down")).toBeNull();
  });

  it("does not mutate the list it is given", () => {
    const original = [...siblings];
    moveSiblingOrder(siblings, "alpha", "down");
    expect(siblings).toEqual(original);
  });
});

describe("the reordered tree", () => {
  it("renders the notes in the persisted order after the reorder is applied", () => {
    const workspace = [
      note("_index.md", "# Home\n"),
      note("alpha.md", "# Alpha\n"),
      note("beta.md", "# Beta\n"),
    ];

    const plan = planReorderNotes(workspace, "", ["beta", "alpha"]);
    const contentByFile = new Map(
      workspace.map((file) => [file.path, file.content] as const),
    );
    const rewritten = workspace.map((file) => ({
      path: file.path,
      order: plan.updates.find((update) => update.path === file.path)
        ? Number(
            /order: (\d+)/.exec(
              plan.updates.find((update) => update.path === file.path)!.content,
            )![1],
          )
        : undefined,
      content: contentByFile.get(file.path),
    }));

    const root = buildNoteTree(rewritten);
    expect(root.children.map((child) => child.path)).toEqual(["beta", "alpha"]);
    expect(find(root, "beta")?.order).toBe(10);
  });
});
