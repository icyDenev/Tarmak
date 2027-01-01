/** A page of the menu. The menu shows the tab and gives the page its room; the page looks after what is in it. */
export interface MenuTab {
  id: string;
  label: string;
  /** What is chosen now, in a word or two, for the tab itself. */
  value: () => string;
  /** The page. Asked for once, when the menu is made. */
  el: HTMLElement;
  /** Bring the page up to date: before it is shown, and when something it shows has changed elsewhere. */
  refresh?: () => void;
  /** Called on every frame while the menu is open. */
  tick?: () => void;
}
