/**
 * Pure inline SVG icon module — `@stout/ui` icon primitives.
 *
 * All icons are `aria-hidden="true"` by default so they are decorative and
 * invisible to screen readers unless the caller passes `aria-hidden={false}` or
 * `aria-label`. Zero external icon packages — every shape is an inline `<svg>`
 * so there is no network request, no bundling surprise, and no font dependency.
 *
 * Usage:
 *   <HomeIcon />                        — decorative, 16×16, currentColor
 *   <SearchIcon className="my-icon" />  — apply sizing/colour via CSS
 */

import type { ReactElement, SVGAttributes } from "react";

type IconProps = SVGAttributes<SVGSVGElement> & {
  /** Override size (default 16). Both width and height are set to this. */
  size?: number;
};

function IconBase({
  size = 16,
  "aria-hidden": ariaHidden = true,
  children,
  ...rest
}: IconProps): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
      {...rest}
    >
      {children}
    </svg>
  );
}

// ---- Workspace toolbar -------------------------------------------------------

/** Three horizontal lines (hamburger / navigation pane). */
export function NavigationIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <line x1="2" y1="4" x2="14" y2="4" />
      <line x1="2" y1="8" x2="14" y2="8" />
      <line x1="2" y1="12" x2="14" y2="12" />
    </IconBase>
  );
}

/** Bidirectional horizontal arrows (wide note). */
export function WideIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M2 8h12M2 8l3-3M2 8l3 3M14 8l-3-3M14 8l-3 3" />
    </IconBase>
  );
}

/** Four stacked rows with a right-side column (context pane). */
export function ContextIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <rect x="2" y="2" width="12" height="12" rx="1" />
      <line x1="10" y1="2" x2="10" y2="14" />
    </IconBase>
  );
}

// ---- Navigation panel --------------------------------------------------------

/** "S" letterform in a rounded square (brand mark). */
export function BrandIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <rect x="3" y="3" width="10" height="10" rx="2" />
      <path d="M6 6.5c0-.83.67-1.5 2-1.5h.5c.83 0 1.5.67 1.5 1.5S9.33 8 8.5 8H7.5C6.67 8 6 8.67 6 9.5S6.67 11 7.5 11H8c1.33 0 2-.67 2-1.5" />
    </IconBase>
  );
}

/** A document with a folded corner (note in tree). */
export function NoteIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M4 2h6l4 4v8a1 1 0 01-1 1H4a1 1 0 01-1-1V3a1 1 0 011-1z" />
      <polyline points="10,2 10,6 14,6" />
    </IconBase>
  );
}

/** A folder (parent note in tree). */
export function FolderIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M2 5a1 1 0 011-1h4l2 2h5a1 1 0 011 1v6a1 1 0 01-1 1H3a1 1 0 01-1-1V5z" />
    </IconBase>
  );
}

/** A house outline (Home / root node). */
export function HomeIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M2 7L8 2l6 5v6a1 1 0 01-1 1H9v-3H7v3H3a1 1 0 01-1-1V7z" />
    </IconBase>
  );
}

/** Plus sign (new note). */
export function PlusIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <line x1="8" y1="2" x2="8" y2="14" />
      <line x1="2" y1="8" x2="14" y2="8" />
    </IconBase>
  );
}

/** Magnifying glass (search). */
export function SearchIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="6.5" cy="6.5" r="4" />
      <line x1="9.5" y1="9.5" x2="14" y2="14" />
    </IconBase>
  );
}

/** Pencil (rename). */
export function RenameIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M11 2l3 3L5 14H2v-3L11 2z" />
    </IconBase>
  );
}

/** Curved arrow (move). */
export function MoveIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M4 10H10a4 4 0 100-8" />
      <polyline points="12,8 14,10 12,12" />
    </IconBase>
  );
}

// ---- Note header -------------------------------------------------------------

/** Right-pointing chevron (breadcrumb separator). */
export function ChevronRightIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <polyline points="6,2 10,8 6,14" />
    </IconBase>
  );
}

/** Down-pointing chevron (expand). */
export function ChevronDownIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <polyline points="2,6 8,10 14,6" />
    </IconBase>
  );
}

/** Up-pointing chevron (collapse). */
export function ChevronUpIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <polyline points="2,10 8,6 14,10" />
    </IconBase>
  );
}

/** Sliders (metadata / settings). */
export function MetadataIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <line x1="4" y1="4" x2="4" y2="12" />
      <circle cx="4" cy="7" r="2" />
      <line x1="12" y1="4" x2="12" y2="12" />
      <circle cx="12" cy="9" r="2" />
      <line x1="8" y1="2" x2="8" y2="14" />
      <circle cx="8" cy="5" r="2" />
    </IconBase>
  );
}

/** Calendar (created date). */
export function CalendarIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <rect x="2" y="3" width="12" height="12" rx="1" />
      <line x1="2" y1="7" x2="14" y2="7" />
      <line x1="5" y1="1" x2="5" y2="4" />
      <line x1="11" y1="1" x2="11" y2="4" />
    </IconBase>
  );
}

/** Clock (updated date). */
export function ClockIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="8" cy="8" r="6" />
      <polyline points="8,5 8,8 10,10" />
    </IconBase>
  );
}

/** Tag (frontmatter tags). */
export function TagIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M2 2h5l7 7a2 2 0 010 2.83l-2.83 2.83a2 2 0 01-2.83 0L2 7V2z" />
      <circle cx="5.5" cy="5.5" r="1.2" />
    </IconBase>
  );
}

/** Paperclip (attach image). */
export function AttachIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M13.5 6.5l-7 7a3.54 3.54 0 01-5-5l7-7a2.36 2.36 0 013.33 3.33l-7 7a1.18 1.18 0 01-1.67-1.67L10 4" />
    </IconBase>
  );
}

// ---- Contextual utilities panel ---------------------------------------------

/** Info circle (details section). */
export function DetailsIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <circle cx="8" cy="8" r="6" />
      <line x1="8" y1="8" x2="8" y2="12" />
      <circle cx="8" cy="5" r="0.5" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

/** Bullet list (outline section). */
export function OutlineIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <line x1="6" y1="4" x2="14" y2="4" />
      <line x1="6" y1="8" x2="14" y2="8" />
      <line x1="6" y1="12" x2="14" y2="12" />
      <circle cx="3" cy="4" r="1" fill="currentColor" stroke="none" />
      <circle cx="3" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="3" cy="12" r="1" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

/** Two arrows forming a chain (links section). */
export function LinksIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <path d="M6 10a2 2 0 002 2h2a4 4 0 000-8H8a2 2 0 00-2 2" />
      <path d="M10 6a2 2 0 00-2-2H6a4 4 0 000 8h2a2 2 0 002-2" />
    </IconBase>
  );
}

/** Heartbeat pulse (system health). */
export function SystemIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <polyline points="2,8 5,8 7,4 9,12 11,8 14,8" />
    </IconBase>
  );
}

// ---- X (remove / close) ------------------------------------------------------
export function XIcon(props: IconProps): ReactElement {
  return (
    <IconBase {...props}>
      <line x1="4" y1="4" x2="12" y2="12" />
      <line x1="12" y1="4" x2="4" y2="12" />
    </IconBase>
  );
}
