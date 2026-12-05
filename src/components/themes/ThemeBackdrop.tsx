import { themeOverlay, themeWallpaperStyle, type BoardTheme } from '@/lib/themes/types';

/**
 * Imagem de fundo do tema, enquadrada (posição e zoom), com a vinheta e o escurecimento por cima. Fica atrás de todo o
 * conteúdo do pai, que precisa de `position: relative`, `overflow: hidden` e `isolation: isolate` (a camada usa
 * z-index -1). Sem imagem não desenha nada: o fundo padrão vem de `--page-bg` (`themeVars`).
 */
export function ThemeBackdrop({ theme }: { theme: BoardTheme | null | undefined }) {
  const wallpaper = themeWallpaperStyle(theme ?? null);
  if (!wallpaper) return null;
  return (
    <div aria-hidden style={{ position: 'absolute', inset: 0, zIndex: -1, overflow: 'hidden', pointerEvents: 'none', borderRadius: 'inherit' }}>
      <div style={{ position: 'absolute', inset: 0, ...wallpaper }} />
      <div style={{ position: 'absolute', inset: 0, background: themeOverlay(theme ?? null) }} />
    </div>
  );
}
