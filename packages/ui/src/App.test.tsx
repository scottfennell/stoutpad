import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
  act,
} from "@testing-library/react";
import { App } from "./App.js";
import type { EditorComponent } from "./editor.js";
import {
  ATTACHMENT_PATH,
  dateKey,
  HEALTH_PATH,
  humanDateLabel,
  LINKS_PATH,
  NOTE_CREATE_PATH,
  NOTE_MOVE_PATH,
  NOTE_ORDER_PATH,
  NOTE_PATH,
  NOTE_RENAME_PATH,
  SEARCH_PATH,
  SYNC_PATH,
  TREE_PATH,
  type ConflictNotification,
  type HealthStatus,
  type LinkGraphResponse,
  type NoteContentResponse,
  type NoteSyncResponse,
  type NoteTreeResponse,
  type SearchResponse,
} from "@stout/core";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const health: HealthStatus = {
  status: "ok",
  service: "stout",
  database: true,
  migration: 1,
  timestamp: new Date().toISOString(),
};

const tree: NoteTreeResponse = {
  root: {
    path: "",
    title: "Home",
    file: "_index.md",
    kind: "parent",
    children: [
      {
        path: "projects",
        title: "Projects",
        file: "projects/_index.md",
        kind: "parent",
        children: [
          {
            path: "projects/ideas",
            title: "Ideas",
            file: "projects/ideas.md",
            kind: "leaf",
            children: [],
          },
        ],
      },
      { path: "notes", title: "Notes", file: "notes.md", kind: "leaf", children: [] },
    ],
  },
};

/** Stub `fetch` so each endpoint returns its own payload. */
function stubApi(payloads: Record<string, unknown>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = payloads[url];
      if (body === undefined) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

/** A trivial Editor seam implementation that just shows the Markdown it gets. */
const FakeEditor: EditorComponent = ({ markdown }) => (
  <pre data-testid="fake-editor">{markdown}</pre>
);

/** An Editor seam that emits an edit (through the seam) when its button is clicked. */
const EditableFake: EditorComponent = ({ markdown, onChange }) => (
  <button
    type="button"
    data-testid="editor-edit"
    onClick={() => onChange?.(`${markdown}edited\n`)}
  >
    edit
  </button>
);

/**
 * An Editor seam that surfaces the injected wikilink context: the autocomplete
 * titles, a sample resolution, and a button that navigates a `[[link]]` target —
 * so the App's tree → resolver → navigate wiring is testable without TipTap.
 */
const WikiLinkProbe: EditorComponent = ({ wikiLinks }) => (
  <div>
    <span data-testid="wikilink-titles">{(wikiLinks?.titles ?? []).join(",")}</span>
    <span data-testid="wikilink-resolve">
      {wikiLinks?.resolve("Projects") ?? "broken"}
    </span>
    <span data-testid="wikilink-resolve-missing">
      {wikiLinks?.resolve("Nope") ?? "broken"}
    </span>
    <button
      type="button"
      data-testid="wikilink-nav"
      onClick={() =>
        wikiLinks?.onNavigate?.(wikiLinks.resolve("Projects") ?? "", "Projects")
      }
    >
      go to projects
    </button>
  </div>
);

describe("App", () => {
  it("toggles children without selecting the parent and persists across remounts", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });
    const view = render(<App Editor={FakeEditor} />);
    const toggle = await screen.findByRole("button", { name: "Collapse Projects" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByRole("button", { name: "Ideas" })).toBeNull();
    expect(screen.getByTestId("note-empty")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand Projects" }).getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(localStorage.getItem("stout:collapsed-tree-nodes")).toBe('["projects"]'));
    view.unmount();
    render(<App Editor={FakeEditor} />);
    const expand = await screen.findByRole("button", { name: "Expand Projects" });
    expect(screen.queryByRole("button", { name: "Ideas" })).toBeNull();
    fireEvent.click(expand);
    expect(screen.getByRole("button", { name: "Ideas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse Projects" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("opens collapsed ancestors when a search result selects a nested note", async () => {
    localStorage.setItem("stout:collapsed-tree-nodes", JSON.stringify(["", "projects", "stale"]));
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${SEARCH_PATH}?q=ideas`]: { query: "ideas", mode: "keyword", results: [{ path: "projects/ideas", title: "Ideas", snippet: "", score: 1 }] },
      [`${NOTE_PATH}?path=projects%2Fideas`]: { path: "projects/ideas", file: "projects/ideas.md", markdown: "# Ideas\n" },
    });
    render(<App Editor={FakeEditor} debounceMs={0} />);
    await screen.findByRole("button", { name: "Expand Home" });
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "ideas" } });
    fireEvent.click(await screen.findByTestId("search-result"));
    const selected = await within(screen.getByRole("navigation", { name: "Notes" })).findByRole("button", { name: "Ideas" });
    expect(selected.getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: "Collapse Home" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Collapse Projects" }).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(localStorage.getItem("stout:collapsed-tree-nodes")).toBe("[]"));
  });

  it("renders the health result returned by the server", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });

    render(<App />);

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("ok"),
    );
    expect(screen.getByTestId("database").textContent).toBe("connected");
    expect(screen.getByTestId("migration").textContent).toBe("1");
  });

  it("renders the note hierarchy in the left navigation panel", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });

    render(<App Editor={FakeEditor} />);

    await waitFor(() =>
      expect(screen.getAllByTestId("note-title").length).toBeGreaterThan(0),
    );
    const titles = screen
      .getAllByTestId("note-title")
      .map((el) => el.textContent);
    // Root, nested parent, nested leaf, and a top-level leaf are all rendered.
    expect(titles).toEqual(
      expect.arrayContaining(["Home", "Projects", "Ideas", "Notes"]),
    );
  });

  it("opens a note in the center panel when its tree item is clicked", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n\n- [x] Done\n- [ ] Todo\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);

    // Nothing is open until a note is selected.
    expect(await screen.findByTestId("note-empty")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    await waitFor(() =>
      expect(screen.getByTestId("fake-editor").textContent).toContain("# Notes"),
    );
    expect(screen.getByTestId("note-content").getAttribute("data-note-path")).toBe(
      "notes",
    );
  });

  it("autosaves edits to the note's wip branch via POST /api/note/sync", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    const syncResponse: NoteSyncResponse = {
      path: "notes",
      action: "autosave",
      wipBranch: "wip/notes",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
      // Every wip-branch action posts to the bare sync path (no query string).
      [SYNC_PATH]: syncResponse,
    });

    render(<App Editor={EditableFake} debounceMs={0} />);

    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    // Editing through the seam fires onChange → debounced autosave to wip.
    fireEvent.click(await screen.findByTestId("editor-edit"));

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        SYNC_PATH,
        expect.objectContaining({ method: "POST" }),
      ),
    );

    // The autosave posts the note identity, the autosave action, and the edited
    // Markdown — never the old `POST /api/note` commit-on-save path.
    const body = syncBodies()[0];
    expect(body.action).toBe("autosave");
    expect(body.path).toBe("notes");
    expect(body.markdown).toContain("edited");
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(
          ([url, init]) =>
            url === NOTE_PATH && (init as RequestInit | undefined)?.method === "POST",
        ),
    ).toBe(false);
  });

  it("squash-merges the session into main when the window blurs", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
      [SYNC_PATH]: { path: "notes", action: "autosave", wipBranch: "wip/notes" },
    });

    render(<App Editor={EditableFake} debounceMs={50} />);

    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    // Buffer an edit, then blur before the debounce fires: focus-leave flushes
    // the pending edit to wip, then squashes the wip branch into main.
    fireEvent.click(await screen.findByTestId("editor-edit"));
    window.dispatchEvent(new Event("blur"));

    await waitFor(() =>
      expect(syncBodies().map((b) => b.action)).toEqual(
        expect.arrayContaining(["autosave", "squash", "delete-wip"]),
      ),
    );
  });
});

/** Parsed bodies of every `POST /api/note/sync` call, in order. */
function syncBodies(): Array<{ path: string; action: string; markdown?: string }> {
  return vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) =>
        url === SYNC_PATH && (init as RequestInit | undefined)?.method === "POST",
    )
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

/**
 * Stub `fetch` with per-route status + body control, so a rejected mutation can
 * return a 400 `{ error }`. Routes are keyed by URL (the mutation paths are all
 * distinct), defaulting to status 200.
 */
function stubRoutes(
  routes: Record<string, { status?: number; body: unknown }>,
): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const route = routes[url];
      if (route === undefined) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
    }),
  );
}

/** Parsed bodies of every POST to `url`, in order. */
function postBodies(url: string): Array<Record<string, unknown>> {
  return vi
    .mocked(fetch)
    .mock.calls.filter(
      ([u, init]) => u === url && (init as RequestInit | undefined)?.method === "POST",
    )
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

/** Count of GET requests to `url` (a tree reload bumps this). */
function getCount(url: string): number {
  return vi
    .mocked(fetch)
    .mock.calls.filter(
      ([u, init]) =>
        u === url && (init as RequestInit | undefined)?.method !== "POST",
    ).length;
}

function editorScrollContainer(): HTMLDivElement {
  const container = screen
    .getByTestId("editor-panel")
    .querySelector(".panel__scroll") as HTMLDivElement | null;
  if (container === null) throw new Error("editor scroll container not found");
  return container;
}

/**
 * Fill the in-app prompt dialog and confirm it. Replaces the old `window.prompt`
 * stub: a mutation now opens a modal textbox + submit button.
 */
async function fillDialog(value: string, submitLabel: string): Promise<void> {
  const input = (await screen.findByRole("textbox")) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: submitLabel }));
}

describe("App note mutations", () => {
  it("creates a child note under a parent and reselects it", async () => {
    const created: NoteContentResponse = {
      path: "projects/tasks",
      file: "projects/tasks.md",
      markdown: "# Tasks\n",
    };
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "projects/tasks", file: "projects/tasks.md" } },
      [`${NOTE_PATH}?path=projects%2Ftasks`]: { body: created },
    });

    render(<App Editor={FakeEditor} />);

    fireEvent.click(await screen.findByRole("button", { name: "New note under Projects" }));
    await fillDialog("Tasks", "Create");

    // The create endpoint receives the parent identity + the prompted name...
    await waitFor(() =>
      expect(postBodies(NOTE_CREATE_PATH)).toEqual([
        { parent: "projects", name: "Tasks" },
      ]),
    );
    // ...and the new note is auto-selected (loaded into the center panel).
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("projects/tasks"),
    );
  });

  it("reloads the tree after a successful mutation", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "tasks", file: "tasks.md" } },
      [`${NOTE_PATH}?path=tasks`]: {
        body: { path: "tasks", file: "tasks.md", markdown: "# Tasks\n" },
      },
    });

    render(<App Editor={FakeEditor} />);
    await screen.findByRole("button", { name: "Home" });
    expect(getCount(TREE_PATH)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "New note under Home" }));
    await fillDialog("Tasks", "Create");

    // The tree is refetched once the mutation lands, so the new note appears.
    await waitFor(() => expect(getCount(TREE_PATH)).toBe(2));
  });

  it("renames a note in place", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_RENAME_PATH]: { body: { path: "renamed", file: "renamed.md" } },
      [`${NOTE_PATH}?path=renamed`]: {
        body: { path: "renamed", file: "renamed.md", markdown: "# Renamed\n" },
      },
    });

    render(<App Editor={FakeEditor} />);

    fireEvent.click(await screen.findByRole("button", { name: "Rename Notes" }));
    await fillDialog("Renamed", "Rename");

    await waitFor(() =>
      expect(postBodies(NOTE_RENAME_PATH)).toEqual([
        { path: "notes", name: "Renamed" },
      ]),
    );
  });

  it("moves a note under the parent named in the prompt", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_MOVE_PATH]: { body: { path: "projects/notes", file: "projects/notes.md" } },
      [`${NOTE_PATH}?path=projects%2Fnotes`]: {
        body: { path: "projects/notes", file: "projects/notes.md", markdown: "# Notes\n" },
      },
    });

    render(<App Editor={FakeEditor} />);

    fireEvent.click(await screen.findByRole("button", { name: "Move Notes" }));
    await fillDialog("projects", "Move");

    await waitFor(() =>
      expect(postBodies(NOTE_MOVE_PATH)).toEqual([
        { path: "notes", parent: "projects" },
      ]),
    );
  });

  it("does not call the API when the create prompt is cancelled", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "x", file: "x.md" } },
    });

    render(<App Editor={FakeEditor} />);

    fireEvent.click(await screen.findByRole("button", { name: "New note under Home" }));
    // Dismiss the dialog instead of confirming it.
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    // Give any (unexpected) request a tick to fire, then assert none did.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(postBodies(NOTE_CREATE_PATH)).toEqual([]);
  });

  it("shows the server's error message when a mutation is rejected", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: {
        status: 400,
        body: { error: "a note already exists at projects/ideas" },
      },
    });

    render(<App Editor={FakeEditor} />);

    fireEvent.click(await screen.findByRole("button", { name: "New note under Projects" }));
    await fillDialog("Ideas", "Create");

    expect(
      await screen.findByText(/a note already exists at projects\/ideas/),
    ).toBeTruthy();
    // A rejected create never reshapes the tree, so no reload happens.
    expect(getCount(TREE_PATH)).toBe(1);
  });
});

describe("App note ordering", () => {
  /** The tree row (the drag handle) that wraps a note's title button. */
  function rowOf(title: string): HTMLElement {
    const button = screen
      .getAllByTestId("note-title")
      .find((el) => el.textContent === title);
    if (button === undefined) throw new Error(`no tree row for ${title}`);
    const row = button.closest(".tree__row");
    if (row === null) throw new Error(`no tree row element for ${title}`);
    return row as HTMLElement;
  }

  it("moves a note down among its siblings with the keyboard", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_ORDER_PATH]: { body: { parent: "", order: ["notes", "projects"] } },
    });

    render(<App Editor={FakeEditor} />);
    const projects = await screen.findByRole("button", { name: "Projects" });

    // Alt+ArrowDown moves "Projects" one slot down, past "Notes".
    fireEvent.keyDown(projects, { key: "ArrowDown", altKey: true });

    await waitFor(() =>
      expect(postBodies(NOTE_ORDER_PATH)).toEqual([
        { parent: "", order: ["notes", "projects"] },
      ]),
    );
  });

  it("does not move a note that is already first", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_ORDER_PATH]: { body: { parent: "", order: [] } },
    });

    render(<App Editor={FakeEditor} />);
    const projects = await screen.findByRole("button", { name: "Projects" });

    // "Projects" is the first root child, so Alt+ArrowUp is a no-op.
    fireEvent.keyDown(projects, { key: "ArrowUp", altKey: true });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(postBodies(NOTE_ORDER_PATH)).toEqual([]);
  });

  it("does not reorder without the Alt modifier", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_ORDER_PATH]: { body: { parent: "", order: [] } },
    });

    render(<App Editor={FakeEditor} />);
    const projects = await screen.findByRole("button", { name: "Projects" });

    fireEvent.keyDown(projects, { key: "ArrowDown" });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(postBodies(NOTE_ORDER_PATH)).toEqual([]);
  });

  it("reorders a note by dragging it onto a sibling", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_ORDER_PATH]: { body: { parent: "", order: ["projects", "notes"] } },
    });

    render(<App Editor={FakeEditor} />);
    await screen.findByRole("button", { name: "Projects" });

    const dataTransfer = {
      setData: vi.fn(),
      effectAllowed: "",
      dropEffect: "",
    };
    const notesRow = rowOf("Notes");
    const projectsRow = rowOf("Projects");

    fireEvent.dragStart(notesRow, { dataTransfer });
    fireEvent.dragOver(projectsRow, { dataTransfer });
    fireEvent.drop(projectsRow, { dataTransfer });

    await waitFor(() =>
      expect(postBodies(NOTE_ORDER_PATH)).toEqual([
        { parent: "", order: ["projects", "notes"] },
      ]),
    );
  });

  it("shows the server's error message when a reorder is rejected", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_ORDER_PATH]: {
        status: 400,
        body: { error: "order must list every child of the workspace" },
      },
    });

    render(<App Editor={FakeEditor} />);
    const projects = await screen.findByRole("button", { name: "Projects" });

    fireEvent.keyDown(projects, { key: "ArrowDown", altKey: true });

    expect(
      await screen.findByText(/order must list every child of the workspace/),
    ).toBeTruthy();
  });
});

describe("App wikilinks", () => {
  it("resolves [[link]] targets against the loaded tree by title", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "See [[Projects]]\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={WikiLinkProbe} />);

    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    // Every note title is offered for `[[` autocomplete, in tree order...
    await waitFor(() =>
      expect(screen.getByTestId("wikilink-titles").textContent).toBe(
        "Home,Projects,Ideas,Notes",
      ),
    );
    // ...a real title resolves to its note identity, an unknown one is broken.
    expect(screen.getByTestId("wikilink-resolve").textContent).toBe("projects");
    expect(screen.getByTestId("wikilink-resolve-missing").textContent).toBe("broken");
  });

  it("opens the linked note when a resolved wikilink is followed", async () => {
    const notes: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "See [[Projects]]\n",
    };
    const projects: NoteContentResponse = {
      path: "projects",
      file: "projects/_index.md",
      markdown: "# Projects\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: notes,
      [`${NOTE_PATH}?path=projects`]: projects,
    });

    render(<App Editor={WikiLinkProbe} />);

    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("notes"),
    );

    // Following the link navigates the center panel to the resolved note...
    fireEvent.click(screen.getByTestId("wikilink-nav"));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("projects"),
    );
    // ...without refetching the tree (resolution is client-side).
    expect(getCount(TREE_PATH)).toBe(1);
  });
});

describe("App frontmatter & attachments", () => {
  it("renders the note title and tags as a header from its frontmatter", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown:
        "---\ntitle: My Great Note\ntags: [architecture, draft]\n---\n\n# Body\n\nText.\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    // The frontmatter title heads the panel and the tags render as chips...
    await waitFor(() =>
      expect(screen.getByTestId("note-title-heading").textContent).toBe(
        "My Great Note",
      ),
    );
    expect(screen.getAllByTestId("note-tag").map((el) => el.textContent)).toEqual([
      "#architecture",
      "#draft",
    ]);
    // ...while the editor only ever sees the frontmatter-free Markdown body.
    const editorText = screen.getByTestId("fake-editor").textContent ?? "";
    expect(editorText).toContain("# Body");
    expect(editorText).not.toContain("title:");
    expect(editorText).not.toContain("---");
  });

  it("falls back to a derived title and shows no chips without frontmatter", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    await waitFor(() =>
      expect(screen.getByTestId("note-title-heading").textContent).toBe("Notes"),
    );
    expect(screen.queryByTestId("note-tags")).toBeNull();
  });

  it("uploads an image attachment and embeds it in the note body", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
      [ATTACHMENT_PATH]: { path: "assets/diagram.png" },
      [SYNC_PATH]: { path: "notes", action: "autosave", wipBranch: "wip/notes" },
    });

    render(<App Editor={FakeEditor} debounceMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    const input = await screen.findByTestId("attachment-input");
    const file = new File(["binary"], "Diagram.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });

    // The returned stored path is embedded as an image in the (frontmatter-free)
    // body the editor renders.
    await waitFor(() =>
      expect(screen.getByTestId("fake-editor").textContent).toContain(
        "![Diagram](assets/diagram.png)",
      ),
    );
    // The upload posted the file name and its base64-encoded bytes.
    const uploadBody = postBodies(ATTACHMENT_PATH)[0];
    expect(uploadBody.name).toBe("Diagram.png");
    expect(typeof uploadBody.dataBase64).toBe("string");
  });

  it("surfaces the server's error when an attachment upload is rejected", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [`${NOTE_PATH}?path=notes`]: { body: note },
      [ATTACHMENT_PATH]: { status: 500, body: { error: "disk full" } },
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    const input = await screen.findByTestId("attachment-input");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "x.png", { type: "image/png" })] },
    });

    expect(await screen.findByText("disk full")).toBeTruthy();
  });
});

describe("App metadata header increment", () => {
  it("renders breadcrumbs, navigates via ancestor click, and hides note file path", async () => {
    const ideas: NoteContentResponse = {
      path: "projects/ideas",
      file: "projects/ideas.md",
      markdown: "# Ideas\n",
    };
    const projects: NoteContentResponse = {
      path: "projects",
      file: "projects/_index.md",
      markdown: "# Projects\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=projects%2Fideas`]: ideas,
      [`${NOTE_PATH}?path=projects`]: projects,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ideas" }));

    const breadcrumbs = await screen.findByTestId("note-breadcrumbs");
    expect(breadcrumbs.textContent).toContain("Home");
    expect(breadcrumbs.textContent).toContain("Projects");
    expect(breadcrumbs.textContent).toContain("Ideas");
    expect(screen.queryByTestId("note-file")).toBeNull();

    fireEvent.click(
      within(breadcrumbs).getByRole("button", { name: "Projects" }),
    );
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("projects"),
    );
  });

  it("shows created and updated metadata dates when present", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown:
        "---\ncreated: 2026-12-01\nupdated: 2026-12-08\ntags: [alpha]\n---\n\n# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    const dates = await screen.findByTestId("note-dates");
    expect(dates.textContent).toContain("Created: 2026-12-01");
    expect(dates.textContent).toContain("Updated: 2026-12-08");
  });

  it("expands and collapses metadata editor via explicit toggle", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    const toggle = await screen.findByTestId("metadata-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("note-metadata-editor")).toBeTruthy();

    fireEvent.keyDown(screen.getByTestId("note-metadata-editor"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("note-metadata-editor")).toBeNull(),
    );
  });

  it("requires deliberate upward reveal effort and collapses on meaningful downward scroll", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    const scroller = editorScrollContainer();
    scroller.scrollTop = 0;
    fireEvent.wheel(scroller, { deltaY: -60 });
    expect(screen.queryByTestId("note-metadata-editor")).toBeNull();

    fireEvent.wheel(scroller, { deltaY: -60 });
    await waitFor(() =>
      expect(screen.getByTestId("note-metadata-editor")).toBeTruthy(),
    );

    scroller.scrollTop = 64;
    fireEvent.scroll(scroller);
    await waitFor(() =>
      expect(screen.queryByTestId("note-metadata-editor")).toBeNull(),
    );
  });

  it("edits metadata fields and syncs markdown while preserving body and extra frontmatter", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown:
        "---\ntitle: Original\ncreated: 2026-12-01\nupdated: 2026-12-02\nowner: team\ntags: [alpha]\n---\n\n# Body\n\nKeep me.\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
      [SYNC_PATH]: { path: "notes", action: "autosave", wipBranch: "wip/notes" },
    });

    render(<App Editor={FakeEditor} debounceMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    fireEvent.click(await screen.findByTestId("metadata-toggle"));

    fireEvent.change(screen.getByTestId("metadata-title-input"), {
      target: { value: "Refined " },
    });
    expect((screen.getByTestId("metadata-title-input") as HTMLInputElement).value).toBe(
      "Refined ",
    );
    fireEvent.change(screen.getByTestId("metadata-title-input"), {
      target: { value: "Refined Title" },
    });
    fireEvent.change(screen.getByTestId("metadata-tag-input"), {
      target: { value: "#roadmap" },
    });
    fireEvent.keyDown(screen.getByTestId("metadata-tag-input"), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Remove tag alpha" }));
    fireEvent.change(screen.getByTestId("metadata-created-input"), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(screen.getByTestId("metadata-updated-input"), {
      target: { value: "2026-01-08" },
    });

    await waitFor(() =>
      expect(screen.getByTestId("note-title-heading").textContent).toBe("Refined Title"),
    );
    expect(screen.getAllByTestId("note-tag").map((el) => el.textContent)).toEqual([
      "#roadmap",
    ]);

    await waitFor(() => expect(syncBodies().length).toBeGreaterThan(0));
    const last = syncBodies().at(-1);
    const markdown = last?.markdown ?? "";
    expect(markdown).toContain("title: Refined Title");
    expect(markdown).toContain("created: 2026-01-01");
    expect(markdown).toContain("updated: 2026-01-08");
    expect(markdown).toContain("owner: team");
    expect(markdown).toContain("tags: [roadmap]");
    expect(markdown).toContain("# Body");
    expect(markdown).toContain("Keep me.");
    expect(getCount(TREE_PATH)).toBe(1);
  });

  it("keeps sticky header structure and mobile tabs intact", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    await screen.findByTestId("note-title-heading");

    expect(document.querySelector(".panel--nav .nav__header")).toBeTruthy();
    expect(document.querySelector(".panel--editor .note-header")).toBeTruthy();
    expect(document.querySelector(".panel--utility .utility__header")).toBeTruthy();
    expect(screen.getAllByRole("tab").map((el) => el.textContent)).toEqual([
      "Navigation",
      "Editor",
      "Context",
    ]);
  });
});

/** Fetch calls (any method) whose URL targets the search endpoint, in order. */
function searchCalls(): string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) =>
      typeof input === "string" ? input : (input as URL).toString(),
    )
    .filter((url) => url.startsWith(SEARCH_PATH));
}

describe("App search", () => {
  const searchResponse: SearchResponse = {
    query: "notes",
    mode: "semantic",
    results: [
      { path: "notes", title: "Notes", snippet: "my notes about things", score: 0.91 },
    ],
  };

  it("only queries the index after non-empty input", async () => {
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${SEARCH_PATH}?q=notes`]: searchResponse,
    });

    render(<App Editor={FakeEditor} debounceMs={0} />);

    // The box renders, but an empty query never touches the search endpoint.
    const input = await screen.findByTestId("search-input");
    expect(searchCalls()).toEqual([]);

    fireEvent.change(input, { target: { value: "notes" } });

    // Once there is a query, the (debounced) search fires exactly one request,
    // carrying the typed query in the `q` param.
    await waitFor(() => expect(searchCalls()).toEqual([`${SEARCH_PATH}?q=notes`]));
    // The ranking mode the server actually used is surfaced to the user.
    expect(screen.getByTestId("search-mode").textContent).toBe("semantic");
  });

  it("clears back to no request when the query is emptied", async () => {
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${SEARCH_PATH}?q=notes`]: searchResponse,
    });

    render(<App Editor={FakeEditor} debounceMs={0} />);

    const input = await screen.findByTestId("search-input");
    fireEvent.change(input, { target: { value: "notes" } });
    await waitFor(() => expect(searchCalls().length).toBe(1));

    // Emptying the box returns to idle without firing another search request.
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(screen.queryByTestId("search-results")).toBeNull());
    expect(searchCalls().length).toBe(1);
  });

  it("opens a clicked result in the center panel", async () => {
    const note: NoteContentResponse = {
      path: "notes",
      file: "notes.md",
      markdown: "# Notes\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${SEARCH_PATH}?q=notes`]: searchResponse,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} debounceMs={0} />);

    fireEvent.change(await screen.findByTestId("search-input"), {
      target: { value: "notes" },
    });

    // Clicking a ranked hit selects that note, loading it into the center panel.
    fireEvent.click(await screen.findByTestId("search-result"));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("notes"),
    );
  });
});

describe("App workspace layout", () => {
  it("renders the three workspace panels and the mobile pane switcher", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });

    render(<App Editor={FakeEditor} />);

    // The three regions are always in the DOM; the responsive stylesheet (loaded
    // only by the app entry, never in tests) governs which is visible on a narrow
    // viewport, so there is no per-runtime layout fork to test.
    expect(await screen.findByTestId("nav-panel")).toBeTruthy();
    expect(screen.getByTestId("editor-panel")).toBeTruthy();
    expect(screen.getByTestId("utility-panel")).toBeTruthy();

    // Each panel is a named landmark for assistive tech.
    expect(screen.getByRole("main", { name: "Editor" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Navigation" })).toBeTruthy();
    expect(
      screen.getByRole("complementary", { name: "Note context" }),
    ).toBeTruthy();

    // The single-column switcher offers exactly the three panes. They are tabs,
    // not buttons, so they never collide with same-named tree / nav buttons.
    expect(screen.getAllByRole("tab").map((el) => el.textContent)).toEqual([
      "Navigation",
      "Editor",
      "Context",
    ]);
  });

  it("keeps the context panel empty until a note is selected", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });

    render(<App Editor={FakeEditor} />);

    // The utilities panel is contextual to the open note — empty until one is.
    expect(await screen.findByTestId("utility-empty")).toBeTruthy();
  });
});

describe("App utility panel", () => {
  const note: NoteContentResponse = {
    path: "notes",
    file: "notes.md",
    markdown: "# Notes\n\n## Section A\n\n### Subsection\n",
  };
  const projects: NoteContentResponse = {
    path: "projects",
    file: "projects/_index.md",
    markdown: "# Projects\n",
  };
  // Projects → Notes (a backlink into the open note), Notes → Ideas (outbound),
  // and Notes → [[Ghost Note]] (a broken link).
  const links: LinkGraphResponse = {
    edges: [
      { from: "projects", to: "notes" },
      { from: "notes", to: "projects/ideas" },
    ],
    broken: [{ from: "notes", target: "Ghost Note" }],
  };

  it("shows the selected note's details and heading outline", async () => {
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [LINKS_PATH]: links,
      [`${NOTE_PATH}?path=notes`]: note,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("notes"),
    );

    // Details reflect the note's tree node: identity, backing file, and kind.
    const details = screen
      .getAllByTestId("utility-detail")
      .map((el) => el.textContent ?? "");
    expect(details).toEqual(
      expect.arrayContaining([
        expect.stringContaining("notes"),
        expect.stringContaining("notes.md"),
        expect.stringContaining("leaf"),
      ]),
    );

    // The outline flattens the note body's headings, in document order.
    const outline = [
      ...screen.getByTestId("note-outline").querySelectorAll("li"),
    ].map((li) => li.textContent);
    expect(outline).toEqual(["Notes", "Section A", "Subsection"]);
  });

  it("lists backlinks, outbound and broken links, and navigates on click", async () => {
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [LINKS_PATH]: links,
      [`${NOTE_PATH}?path=notes`]: note,
      [`${NOTE_PATH}?path=projects`]: projects,
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));

    // Backlinks: who links *to* this note (Projects), shown by title.
    await waitFor(() =>
      expect(
        screen.getAllByTestId("backlink").map((el) => el.textContent),
      ).toEqual([expect.stringContaining("Projects")]),
    );
    // Outbound: what this note links *to* (Ideas), by title.
    expect(
      screen.getAllByTestId("outbound-link").map((el) => el.textContent),
    ).toEqual([expect.stringContaining("Ideas")]);
    // Broken: the unresolved target title, as written.
    expect(
      screen.getAllByTestId("broken-link").map((el) => el.textContent),
    ).toEqual([expect.stringContaining("Ghost Note")]);

    // Following a backlink opens that note in the center panel — the same
    // navigation the tree, search hits, and wikilinks use.
    fireEvent.click(screen.getByTestId("backlink"));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("projects"),
    );
  });
});

describe("App conflict notifications", () => {
  const notification: ConflictNotification = {
    notePath: "notes",
    noteTitle: "Notes",
    copyPath: "notes (conflict 20240101-000000)",
    copyTitle: "Notes (conflict 20240101-000000)",
    message: "Conflicting edits to Notes were saved as a copy.",
  };

  it("surfaces a conflict copy as a non-blocking toast and opens the copy", async () => {
    const copy: NoteContentResponse = {
      path: notification.copyPath,
      file: `${notification.copyPath}.md`,
      markdown: "# Notes (conflict 20240101-000000)\n",
    };
    stubApi({
      [HEALTH_PATH]: health,
      [TREE_PATH]: tree,
      [`${NOTE_PATH}?path=${encodeURIComponent(copy.path)}`]: copy,
    });

    // The conflict sink is handed a `notify` handle on mount; the PWA sync
    // runtime would drive it, here the test does.
    let notify: ((n: ConflictNotification) => void) | null = null;
    render(<App Editor={FakeEditor} onConflicts={(fn) => (notify = fn)} />);
    await waitFor(() => expect(notify).not.toBeNull());

    // Nothing is shown until a conflict actually happens — quiet by default.
    expect(screen.queryByTestId("conflict-toasts")).toBeNull();

    act(() => notify!(notification));

    // The toast lands in a polite live region (never a modal), stating what
    // happened, with the editor still fully interactive behind it.
    const toasts = await screen.findByTestId("conflict-toasts");
    expect(toasts.getAttribute("role")).toBe("status");
    expect(toasts.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTestId("conflict-toast").textContent).toContain(
      "saved as a copy",
    );

    // "Open copy" navigates the center panel to the saved sibling note — the
    // same navigation the tree and wikilinks use, so the user never loses work.
    fireEvent.click(screen.getByTestId("conflict-open-copy"));
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe(copy.path),
    );
  });

  it("dismisses a conflict toast on request", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });

    let notify: ((n: ConflictNotification) => void) | null = null;
    render(<App Editor={FakeEditor} onConflicts={(fn) => (notify = fn)} />);
    await waitFor(() => expect(notify).not.toBeNull());

    act(() => notify!(notification));
    expect(await screen.findByTestId("conflict-toast")).toBeTruthy();

    // Dismissal removes the toast entirely; the workspace was never blocked.
    fireEvent.click(screen.getByTestId("conflict-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("conflict-toast")).toBeNull());
  });
});


describe("workspace preferences", () => {
  const note: NoteContentResponse = { path: "notes", file: "notes.md", markdown: "# Notes\n" };

  it("places controls in their panels and persists their states after remount", async () => {
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree, [`${NOTE_PATH}?path=notes`]: note });
    const { unmount } = render(<App Editor={FakeEditor} />);
    expect(document.querySelector(".workspace-toolbar")).toBeNull();
    const shell = document.querySelector(".app-shell")!;
    expect(shell.getAttribute("data-navigation")).toBe("false");
    expect(shell.getAttribute("data-context")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(shell.getAttribute("data-navigation")).toBe("true");
    expect(screen.getByRole("button", { name: "Collapse navigation" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Collapse context" }));
    expect(shell.getAttribute("data-context")).toBe("false");
    expect(screen.getByRole("button", { name: "Expand context" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Expand context" }));
    expect(shell.getAttribute("data-context")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Collapse context" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    const wide = await screen.findByRole("button", { name: "Wide note" });
    expect(wide.closest(".note-header")).toBeTruthy();
    fireEvent.click(wide);
    expect(wide.getAttribute("aria-pressed")).toBe("true");
    unmount();
    render(<App Editor={FakeEditor} />);
    expect(document.querySelector(".app-shell")?.getAttribute("data-navigation")).toBe("true");
    expect(document.querySelector(".app-shell")?.getAttribute("data-context")).toBe("false");
    expect(document.querySelector(".app-shell")?.getAttribute("data-wide")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
  });

  it("loads legacy booleans and keeps mobile tabs working", () => {
    localStorage.setItem("stout.workspace.v1", JSON.stringify({ navigation: true, context: false, wide: false }));
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });
    render(<App />);
    const shell = document.querySelector(".app-shell")!;
    expect(shell.getAttribute("data-navigation")).toBe("true");
    expect(shell.getAttribute("data-context")).toBe("false");
    for (const [name, pane] of [["Navigation", "nav"], ["Context", "utility"], ["Editor", "editor"]]) {
      const tab = screen.getByRole("tab", { name });
      fireEvent.click(tab);
      expect(tab.getAttribute("aria-selected")).toBe("true");
      expect(shell.getAttribute("data-mobile-pane")).toBe(pane);
    }
  });

  it("recovers from malformed stored preferences", () => {
    localStorage.setItem("stout.workspace.v1", "invalid");
    stubApi({ [HEALTH_PATH]: health, [TREE_PATH]: tree });
    render(<App />);
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse context" })).toBeTruthy();
  });
});

describe("App journal calendar", () => {
  /** Local noon on the fixed "today" the calendar tests run against. */
  const TODAY = new Date(2026, 11, 11, 12, 0, 0);

  function journalTree(withDay: boolean): NoteTreeResponse {
    return {
      root: {
        ...tree.root,
        children: [
          ...tree.root.children,
          ...(withDay
            ? [
                {
                  path: "journal",
                  title: "Journal",
                  file: "journal/_index.md",
                  kind: "parent" as const,
                  children: [
                    {
                      path: "journal/2026-12-10",
                      title: "December 10, 2026",
                      file: "journal/2026-12-10.md",
                      kind: "leaf" as const,
                      children: [],
                    },
                  ],
                },
              ]
            : []),
        ],
      },
    };
  }

  /** A tree whose journal folder holds the given daily notes. */
  function journalTreeWith(days: string[]): NoteTreeResponse {
    return {
      root: {
        ...tree.root,
        children: [
          ...tree.root.children,
          {
            path: "journal",
            title: "Journal",
            file: "journal/_index.md",
            kind: "parent" as const,
            children: days.map((day) => ({
              path: `journal/${day}`,
              title: day,
              file: `journal/${day}.md`,
              kind: "leaf" as const,
              children: [],
            })),
          },
        ],
      },
    };
  }

  /** Stub the API; create requests answer with the identity they would produce. */
  function stubJournalApi(treeBody: NoteTreeResponse): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const json = (body: unknown): Response =>
          new Response(JSON.stringify(body), { status: 200 });
        if (url === HEALTH_PATH) return json(health);
        if (url === TREE_PATH) return json(treeBody);
        if (url === NOTE_CREATE_PATH) {
          const { parent, name } = JSON.parse(init?.body as string) as {
            parent: string;
            name: string;
          };
          const path = parent === "" ? name : `${parent}/${name}`;
          return json({ path, file: `${path}.md` });
        }
        if (url.startsWith(`${NOTE_PATH}?path=`)) {
          const path = decodeURIComponent(url.slice(`${NOTE_PATH}?path=`.length));
          return json({ path, file: `${path}.md`, markdown: "# Day\n" });
        }
        return new Response("not found", { status: 404 });
      }),
    );
  }

  function calendar() {
    return within(screen.getByTestId("journal"));
  }

  function useToday(): void {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders a labelled calendar above the empty state, with full-date day buttons", async () => {
    useToday();
    stubJournalApi(journalTree(false));
    render(<App Editor={FakeEditor} />);

    const region = await screen.findByRole("region", { name: "Journal" });
    expect(within(region).getByRole("heading", { name: "Journal" })).toBeTruthy();
    expect(calendar().getByTestId("journal-month").textContent).toBe("December 2026");
    expect(calendar().getAllByRole("button", { name: /^[A-Z][a-z]+ \d+, \d{4}$/u })).toHaveLength(42);

    const today = calendar().getByRole("button", { name: "December 11, 2026" });
    expect(today.getAttribute("aria-current")).toBe("date");
    expect(today.className).toContain("journal__day--today");

    // Works with no note selected: it sits above the empty state.
    const empty = await screen.findByTestId("utility-empty");
    expect(
      region.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("marks the days that already have a daily note", async () => {
    useToday();
    stubJournalApi(journalTreeWith(["2026-12-10"]));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });

    const marked = calendar().getByRole("button", { name: "December 10, 2026" });
    expect(marked.getAttribute("data-marked")).toBe("true");
    expect(marked.className).toContain("journal__day--marked");
    expect(within(marked).getByTestId("journal-dot")).toBeTruthy();

    const unmarked = calendar().getByRole("button", { name: "December 11, 2026" });
    expect(unmarked.getAttribute("data-marked")).toBeNull();
    expect(unmarked.className).not.toContain("journal__day--marked");
    expect(within(unmarked).queryByTestId("journal-dot")).toBeNull();
  });

  it("exposes the marked state to assistive technology, not colour alone", async () => {
    useToday();
    stubJournalApi(journalTreeWith(["2026-12-10"]));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });

    expect(
      calendar()
        .getByRole("button", { name: "December 10, 2026" })
        .getAttribute("aria-description"),
    ).toBe("Has a note");
    expect(
      calendar()
        .getByRole("button", { name: "December 11, 2026" })
        .getAttribute("aria-description"),
    ).toBeNull();
  });

  it("updates the markers when the tree reloads", async () => {
    useToday();
    // The first tree load has no daily note; after the day is created the
    // tree is refetched and now carries it.
    let treeCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const json = (body: unknown): Response =>
          new Response(JSON.stringify(body), { status: 200 });
        if (url === HEALTH_PATH) return json(health);
        if (url === TREE_PATH) {
          treeCalls += 1;
          return json(
            treeCalls > 1 ? journalTreeWith(["2026-12-11"]) : journalTreeWith([]),
          );
        }
        if (url === NOTE_CREATE_PATH) {
          const { parent, name } = JSON.parse(init?.body as string) as {
            parent: string;
            name: string;
          };
          const path = parent === "" ? name : `${parent}/${name}`;
          return json({ path, file: `${path}.md` });
        }
        if (url.startsWith(`${NOTE_PATH}?path=`)) {
          const path = decodeURIComponent(url.slice(`${NOTE_PATH}?path=`.length));
          return json({ path, file: `${path}.md`, markdown: "# Day\n" });
        }
        return new Response("not found", { status: 404 });
      }),
    );
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });
    await screen.findByRole("button", { name: "Projects" });

    const day = (): HTMLElement =>
      calendar().getByRole("button", { name: "December 11, 2026" });
    expect(day().getAttribute("data-marked")).toBeNull();

    fireEvent.click(day());

    await waitFor(() => expect(day().getAttribute("data-marked")).toBe("true"));
  });

  it("opens an existing daily note without creating anything", async () => {
    useToday();
    stubJournalApi(journalTree(true));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });
    await screen.findByRole("button", { name: "Projects" });

    fireEvent.click(calendar().getByRole("button", { name: "December 10, 2026" }));

    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("journal/2026-12-10"),
    );
    expect(postBodies(NOTE_CREATE_PATH)).toEqual([]);
    expect(
      calendar().getByRole("button", { name: "December 10, 2026" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("creates the journal folder and the picked day, seeded with readable content, then opens it", async () => {
    useToday();
    stubJournalApi(journalTree(false));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });
    await screen.findByRole("button", { name: "Projects" });

    fireEvent.click(calendar().getByRole("button", { name: "December 11, 2026" }));

    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("journal/2026-12-11"),
    );
    expect(postBodies(NOTE_CREATE_PATH)).toEqual([
      { parent: "", name: "journal" },
      {
        parent: "journal",
        name: "2026-12-11",
        content:
          "---\ntitle: December 11, 2026\ncreated: 2026-12-11\nupdated: 2026-12-11\n---\n\n# December 11, 2026\n",
      },
    ]);
  });

  it("creates only the day when the journal folder already exists", async () => {
    useToday();
    stubJournalApi(journalTree(true));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });
    await screen.findByRole("button", { name: "Projects" });

    fireEvent.click(calendar().getByRole("button", { name: "December 9, 2026" }));

    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("journal/2026-12-09"),
    );
    const bodies = postBodies(NOTE_CREATE_PATH);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ parent: "journal", name: "2026-12-09" });
  });

  it("creates a day only once, however often it is picked", async () => {
    useToday();
    // The tree never learns about the new day, so only the guards prevent a duplicate.
    stubJournalApi(journalTree(false));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });
    await screen.findByRole("button", { name: "Projects" });

    const day = calendar().getByRole("button", { name: "December 11, 2026" });
    // A double click while the first create is still in flight...
    fireEvent.click(day);
    fireEvent.click(day);
    await waitFor(() =>
      expect(
        screen.getByTestId("note-content").getAttribute("data-note-path"),
      ).toBe("journal/2026-12-11"),
    );
    // ...and a later re-pick after it completed.
    fireEvent.click(day);
    await waitFor(() => expect(getCount(TREE_PATH)).toBeGreaterThanOrEqual(2));

    const dayCreates = postBodies(NOTE_CREATE_PATH).filter(
      (body) => body.name === "2026-12-11",
    );
    expect(dayCreates).toHaveLength(1);
  });

  it("navigates between months", async () => {
    useToday();
    stubJournalApi(journalTree(false));
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });

    fireEvent.click(calendar().getByRole("button", { name: "Previous month" }));
    expect(calendar().getByTestId("journal-month").textContent).toBe("November 2026");
    expect(calendar().getByRole("button", { name: "November 15, 2026" })).toBeTruthy();

    fireEvent.click(calendar().getByRole("button", { name: "Next month" }));
    fireEvent.click(calendar().getByRole("button", { name: "Next month" }));
    expect(calendar().getByTestId("journal-month").textContent).toBe("January 2027");
    expect(calendar().getByRole("button", { name: "January 15, 2027" })).toBeTruthy();
  });

  it("does not create a day while the note tree is unavailable", async () => {
    useToday();
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { status: 500, body: { error: "boom" } },
    });
    render(<App Editor={FakeEditor} />);
    await screen.findByRole("region", { name: "Journal" });

    fireEvent.click(calendar().getByRole("button", { name: "December 11, 2026" }));

    await waitFor(() =>
      expect(screen.getByTestId("journal-error").textContent).toContain("note tree"),
    );
    // The tree is what tells us whether the day already exists, so no create
    // request may be sent without it.
    expect(postBodies(NOTE_CREATE_PATH)).toEqual([]);
  });
});

describe("App new-note flow", () => {
  /** A freshly created note: created/updated frontmatter, and no title yet. */
  const untitledNote = (path: string): NoteContentResponse => ({
    path,
    file: path + ".md",
    markdown: "---\ncreated: 2026-12-14\nupdated: 2026-12-14\n---\n\n",
  });

  it("creates a top-level note straight away and puts the caret in the title", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "untitled", file: "untitled.md" } },
      [`${NOTE_PATH}?path=untitled`]: { body: untitledNote("untitled") },
      [SYNC_PATH]: {
        body: { path: "untitled", action: "autosave", wipBranch: "wip/untitled" },
      },
    });

    render(<App Editor={FakeEditor} />);

    // No naming dialog: the note is created at the workspace root at once.
    fireEvent.click(await screen.findByRole("button", { name: "New Note" }));
    await waitFor(() => expect(postBodies(NOTE_CREATE_PATH)).toHaveLength(1));
    const [create] = postBodies(NOTE_CREATE_PATH);
    expect(create.parent).toBe("");
    expect(create.name).toBe("Untitled");
    expect(String(create.content)).toContain("created:");

    // The note opens with the metadata panel open and the caret in the title,
    // so a title can be typed straight away.
    const input = (await screen.findByTestId(
      "metadata-title-input",
    )) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.value).toBe("");
  });

  it("titles a fresh note with the current date when the title is left empty", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "untitled", file: "untitled.md" } },
      [`${NOTE_PATH}?path=untitled`]: { body: untitledNote("untitled") },
      [SYNC_PATH]: {
        body: { path: "untitled", action: "autosave", wipBranch: "wip/untitled" },
      },
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "New Note" }));
    const input = (await screen.findByTestId(
      "metadata-title-input",
    )) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));

    // Moving away from an untouched title falls back to the current date.
    fireEvent.blur(input);
    const label = humanDateLabel(dateKey(new Date()));
    await waitFor(() =>
      expect(
        (screen.getByTestId("metadata-title-input") as HTMLInputElement).value,
      ).toBe(label),
    );
    expect(screen.getByTestId("note-title-heading").textContent).toBe(label);
  });

  it("keeps a typed title instead of the date fallback", async () => {
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: tree },
      [NOTE_CREATE_PATH]: { body: { path: "untitled", file: "untitled.md" } },
      [`${NOTE_PATH}?path=untitled`]: { body: untitledNote("untitled") },
      [SYNC_PATH]: {
        body: { path: "untitled", action: "autosave", wipBranch: "wip/untitled" },
      },
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "New Note" }));
    const input = await screen.findByTestId("metadata-title-input");
    await waitFor(() => expect(document.activeElement).toBe(input));

    fireEvent.change(input, { target: { value: "Roadmap" } });
    fireEvent.blur(input);

    await waitFor(() =>
      expect(
        (screen.getByTestId("metadata-title-input") as HTMLInputElement).value,
      ).toBe("Roadmap"),
    );
    expect(screen.getByTestId("note-title-heading").textContent).toBe("Roadmap");
  });

  it("picks the next free placeholder name when Untitled is taken", async () => {
    const taken: NoteTreeResponse = {
      root: {
        path: "",
        title: "Home",
        file: "_index.md",
        kind: "parent",
        children: [
          {
            path: "untitled",
            title: "Untitled",
            file: "untitled.md",
            kind: "leaf",
            children: [],
          },
        ],
      },
    };
    stubRoutes({
      [HEALTH_PATH]: { body: health },
      [TREE_PATH]: { body: taken },
      [NOTE_CREATE_PATH]: { body: { path: "untitled-2", file: "untitled-2.md" } },
      [`${NOTE_PATH}?path=untitled-2`]: { body: untitledNote("untitled-2") },
    });

    render(<App Editor={FakeEditor} />);
    fireEvent.click(await screen.findByRole("button", { name: "New Note" }));

    await waitFor(() => expect(postBodies(NOTE_CREATE_PATH)).toHaveLength(1));
    expect(postBodies(NOTE_CREATE_PATH)[0].name).toBe("Untitled 2");
  });
});
