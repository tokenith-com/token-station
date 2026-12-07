import type { ComponentPropsWithRef, CSSProperties } from "react";

type ThemeSurfaceProps = Omit<ComponentPropsWithRef<"div">, "style"> & {
  themeTokens?: CSSProperties;
};

export function ThemeSurface({ themeTokens, ...props }: ThemeSurfaceProps) {
  return <div {...props} style={themeTokens} />;
}
