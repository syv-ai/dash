import * as React from 'react';
import { Moon, Sun } from 'lucide-react';
import { Switch } from '@renderer/ui/primitives';
import { Segmented } from '@renderer/ui/components';
import { ToastHost } from '../hosts/ToastHost';
import { ConfirmHost } from '../hosts/ConfirmHost';
import { Avatars } from './sections/Avatars';
import { Badges } from './sections/Badges';
import { Banners } from './sections/Banners';
import { Buttons } from './sections/Buttons';
import { Choices } from './sections/Choices';
import { Comboboxes } from './sections/Comboboxes';
import { Dialogs } from './sections/Dialogs';
import { Disclosures } from './sections/Disclosures';
import { Fields } from './sections/Fields';
import { HoverCards } from './sections/HoverCards';
import { Mentions } from './sections/Mentions';
import { Menus } from './sections/Menus';
import { Meters } from './sections/Meters';
import { MovedStrip } from './sections/MovedStrip';
import { OptionPickers } from './sections/OptionPickers';
import { PickLists } from './sections/PickLists';
import { PillTabs } from './sections/PillTabs';
import { Rails } from './sections/Rails';
import { Rings } from './sections/Rings';
import { Rows } from './sections/Rows';
import { Skeletons } from './sections/Skeletons';
import { StretchedControls } from './sections/StretchedControls';
import { Switches } from './sections/Switches';
import { Toasts } from './sections/Toasts';
import { MarkdownTexts } from './sections/MarkdownTexts';
import { TypeRoles } from './sections/TypeRoles';

type Theme = 'dark' | 'light';

/** The theme the URL asks for (`&theme=light`); dark otherwise. */
export function galleryTheme(): Theme {
  return new URLSearchParams(window.location.search).get('theme') === 'light' ? 'light' : 'dark';
}

/** Put the page in `theme`, over what the settings' theme sync set. */
export function showTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/**
 * Dev-only page (`?gallery`, optional `&theme=light`) showing every primitive
 * in `ui/` and its states, for review in both themes. Menus,
 * popovers and the tooltip are pinned open; flip "Pin open" off to use them
 * normally. The dialogs open from their section (a modal dialog takes the
 * page, so it cannot be pinned beside the rest). It opens in `initialTheme`, shown before it mounts.
 */
export function Gallery({ initialTheme }: { initialTheme: Theme }) {
  const [theme, setTheme] = React.useState(initialTheme);
  const [pinned, setPinned] = React.useState(true);
  const pick = (next: Theme) => {
    showTheme(next);
    setTheme(next);
  };

  return (
    <div className="scrollbar-thin-hover h-screen overflow-y-auto bg-ground text-ink">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 p-6">
        <header className="flex items-center gap-4">
          <h1 className="type-title flex-1">Primitives</h1>
          <span className="text-sm text-ink-2">Pin open</span>
          <Switch checked={pinned} onCheckedChange={setPinned} aria-label="Pin overlays open" />
          <Segmented<Theme>
            value={theme}
            onChange={pick}
            fullWidth={false}
            size="sm"
            aria-label="Theme"
            options={[
              { value: 'dark', label: 'Dark', icon: <Moon size={14} strokeWidth={1.8} /> },
              { value: 'light', label: 'Light', icon: <Sun size={14} strokeWidth={1.8} /> },
            ]}
          />
        </header>

        <div className="grid grid-cols-3 gap-4">
          <Buttons pinned={pinned} />
          <Fields />
          <OptionPickers />
          <Badges />
          <Meters />
          <Avatars />
          <HoverCards />
          <Rings />
          <Skeletons />
          <Rails />
          <Rows />
          <Disclosures />
          <PillTabs />
          <MovedStrip />
          <Switches />
          <Menus pinned={pinned} />
          <TypeRoles />
          <MarkdownTexts />
          <Toasts />
          <Banners />
          <Dialogs />
          <Choices />
          <Comboboxes />
          <PickLists />
          <Mentions />
          <StretchedControls />
        </div>
      </div>
      <ToastHost />
      <ConfirmHost />
    </div>
  );
}
