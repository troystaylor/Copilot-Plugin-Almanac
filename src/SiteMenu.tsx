import { Button, Menu, MenuDivider, MenuItemLink, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { LineHorizontal320Regular } from "@fluentui/react-icons";

const REPO_URL = "https://github.com/troystaylor/Copilot-Plugin-Almanac";
const WIQD_URL = "https://microsoft.github.io/wiqd/";

/** A plain click on a link. Anything else (new tab, new window, middle click) is left to the browser. */
const plainClick = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);

/**
 * The site menu in the header: the site's pages and the places it links out to. Pages that are part of the app open
 * without a reload; the rest are ordinary links.
 */
export function SiteMenu({ page, onHome, onChangelog }: { page: "home" | "changelog" | "other"; onHome: () => void; onChangelog: () => void }) {
  const app = (href: string, go: () => void) => ({
    href,
    onClick: (e: React.MouseEvent) => {
      if (!plainClick(e)) return;
      e.preventDefault();
      go();
    },
  });
  const outside = { target: "_blank", rel: "noopener noreferrer" };

  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Button appearance="subtle" icon={<LineHorizontal320Regular />} aria-label="Menu">
          <span className="btn-label">Menu</span>
        </Button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItemLink {...app("/", onHome)} aria-current={page === "home" ? "page" : undefined}>
            All plugins
          </MenuItemLink>
          <MenuItemLink {...app("/changelog/", onChangelog)} aria-current={page === "changelog" ? "page" : undefined}>
            Changelog
          </MenuItemLink>
          <MenuItemLink href="/developers/">For developers</MenuItemLink>
          <MenuItemLink href="/feed.xml">Changes feed (Atom)</MenuItemLink>
          <MenuItemLink href="/privacy/">Privacy</MenuItemLink>
          <MenuDivider />
          <MenuItemLink href={WIQD_URL} {...outside}>
            Work IQ Dev Tools
          </MenuItemLink>
          <MenuItemLink href={REPO_URL} {...outside}>
            Source on GitHub
          </MenuItemLink>
          <MenuItemLink href={`${REPO_URL}/issues/new`} {...outside}>
            Report a problem
          </MenuItemLink>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
