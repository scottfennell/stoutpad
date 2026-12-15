import { Extension } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { Plugin } from "@tiptap/pm/state";

/** Keep editing within the representation GFM can save; reject, with feedback,
 * pasted rich blocks/merged cells and unsupported marks instead of losing them. */
export function tableExtensions(onUnsupported: () => void) {
  return [
    Table.configure({ resizable: false, renderWrapper: true }),
    TableRow,
    TableCell,
    TableHeader,
    Extension.create({
      name: "gfmTablePolicy",
      addProseMirrorPlugins() {
        return [new Plugin({
          filterTransaction(transaction) {
            if (!transaction.docChanged) return true;
            let valid = true;
            transaction.doc.descendants((node) => {
              if (node.type.name !== "table") return;
              node.forEach((row, _offset, rowIndex) => {
                const headerCells = Array.from({ length: row.childCount }, (_, column) =>
                  row.child(column).type.name === "tableHeader");
                valid &&= rowIndex === 0
                  ? headerCells.every(Boolean) || headerCells.every((header) => !header)
                  : headerCells.every((header) => !header);
              });
              node.descendants((child) => {
                if (child.type.name === "tableCell" || child.type.name === "tableHeader") {
                  valid &&= child.attrs.colspan === 1 && child.attrs.rowspan === 1 &&
                    child.childCount === 1 && child.firstChild?.type.name === "paragraph";
                } else if (child.isText) {
                  valid &&= child.marks.length <= 1 && child.marks.every((mark) =>
                    ["bold", "italic", "code"].includes(mark.type.name));
                } else {
                  valid &&= ["tableRow", "paragraph"].includes(child.type.name);
                }
              });
              return false;
            });
            if (!valid) onUnsupported();
            return valid;
          },
          // New rows inherit the column's alignment, including after the
          // original header/body rows are deleted in a later edit.
          appendTransaction(transactions, _oldState, state) {
            if (!transactions.some((transaction) => transaction.docChanged)) return null;
            const transaction = state.tr;
            state.doc.descendants((table, tablePos) => {
              if (table.type.name !== "table") return;
              const align: (string | null)[] = [];
              table.forEach((row) => row.forEach((cell, _offset, column) => {
                if (cell.attrs.align) align[column] ??= cell.attrs.align;
              }));
              table.forEach((row, rowOffset) => row.forEach((cell, cellOffset, column) => {
                const value = align[column] ?? null;
                if (cell.attrs.align !== value) {
                  transaction.setNodeMarkup(tablePos + 2 + rowOffset + cellOffset,
                    undefined, { ...cell.attrs, align: value });
                }
              }));
              return false;
            });
            return transaction.docChanged ? transaction : null;
          },
        })];
      },
    }),
  ];
}
