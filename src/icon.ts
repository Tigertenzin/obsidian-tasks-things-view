import { addIcon } from 'obsidian';

/** The plugin's own icon, used for the ribbon button and the sidebar tab. */
export const ICON_ID = 'tasks-things-view';

/**
 * Three task rows, the first one checked: the same mark as the macOS helper's
 * app and menu bar icons (helper/Sources/Icon.swift, scaled from 24 to 100).
 * The check is cut out of the filled circle (even-odd fill) so it shows the
 * background behind it in any theme.
 */
const SVG = `
<path fill="currentColor" fill-rule="evenodd" d="M5.25 20.8a13.5 13.5 0 1 0 27 0a13.5 13.5 0 1 0-27 0Z M9.98 22.31L17.22 29.47L27.78 17.79L23.4 13.83L16.98 20.93L14.12 18.11Z"/>
<g fill="none" stroke="currentColor" stroke-width="7.9" stroke-linecap="round">
  <circle cx="18.75" cy="50" r="9.6"/>
  <circle cx="18.75" cy="79.2" r="9.6"/>
  <path d="M39.6 20.8H87.5M39.6 50H77.1M39.6 79.2H64.6"/>
</g>`;

export function registerIcon(): void {
    addIcon(ICON_ID, SVG);
}
