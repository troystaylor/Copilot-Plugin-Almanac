import { useEffect, useState } from "react";
import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { App } from "./App";

const query = "(prefers-color-scheme: dark)";

export function Root() {
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // The page styles go on a wrapper inside the provider. A className on the provider itself is also copied onto the
  // element Fluent mounts menus, dialogs and tooltips in, which would paint a full-screen background over the page.
  return (
    <FluentProvider theme={dark ? webDarkTheme : webLightTheme}>
      <div className="root">
        <App />
      </div>
    </FluentProvider>
  );
}
