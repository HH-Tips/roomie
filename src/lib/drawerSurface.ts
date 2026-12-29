import { createContext, useContext } from "react";

export interface DrawerSurfaceState {
  /** True when the drawer is closed or opening and heavy content should be unmounted/hidden. */
  suspended: boolean;
  /** True when the drawer is animating (opening/closing) and loops should pause without unmounting. */
  paused: boolean;
}

export const DrawerSurfaceContext = createContext<DrawerSurfaceState>({
  suspended: false,
  paused: false,
});

export function useDrawerSurface(): DrawerSurfaceState {
  return useContext(DrawerSurfaceContext);
}
