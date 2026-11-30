import { applyTheme, readStoredTheme } from "./lib/theme";

// Runs before React mounts so the first paint already uses the right theme.
applyTheme(readStoredTheme());
