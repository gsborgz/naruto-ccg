'use client';

import { useEffect, useRef, useState } from 'react';
import { prepareWallpaper } from '@/lib/themes/client';
import { PALETTE_IDS, PALETTES, THEME_LIMITS, THEME_RANGES, type BoardTheme } from '@/lib/themes/types';
import { ThemePreview } from './ThemePreview';

/**
 * Formulário de um tema (rascunho): nome, padrão de cores, imagem de fundo e os ajustes de contraste, com a prévia ao
 * lado. A imagem escolhida é tratada aqui (até Full HD, WebP) e fica como data URL até o **Salvar** da página enviá-la.
 * O enquadramento da imagem (posição e zoom) muda nos controles ou direto na prévia: arrastar move, a roda do mouse amplia.
 */
export function ThemeEditor({
  draft,
  onChange,
  onSave,
  onCancel,
  saving,
  error,
  isNew,
}: {
  draft: BoardTheme;
  onChange: (next: BoardTheme) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  error: string | null;
  isNew: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const set = <K extends keyof BoardTheme>(key: K, value: BoardTheme[K]) => onChange({ ...draft, [key]: value });
  const clamp = (key: 'posX' | 'posY' | 'zoom', v: number) => {
    const r = THEME_RANGES[key];
    return Math.min(r.max, Math.max(r.min, v));
  };

  // Enquadrar na prévia: arrastar a imagem (o ponto à vista anda ao contrário do mouse) e a roda do mouse para o zoom.
  const previewRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; posX: number; posY: number } | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const hasWallpaper = !!draft.wallpaper;
  useEffect(() => {
    const el = previewRef.current;
    if (!el || !hasWallpaper) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); // a página não rola enquanto amplia
      const d = latest.current;
      const zoom = Math.round(Math.min(THEME_RANGES.zoom.max, Math.max(THEME_RANGES.zoom.min, d.zoom - e.deltaY * 0.002)) * 100) / 100;
      if (zoom !== d.zoom) changeRef.current({ ...d, zoom });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [hasWallpaper]);
  const framingHandlers = hasWallpaper
    ? {
        onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, posX: draft.posX, posY: draft.posY };
        },
        onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
          const start = drag.current;
          if (!start) return;
          const rect = e.currentTarget.getBoundingClientRect();
          // Com mais zoom a imagem sobra mais: o mesmo arrasto anda menos no ponto, para acompanhar o mouse.
          const k = 100 / Math.max(1, draft.zoom);
          onChange({
            ...draft,
            posX: Math.round(clamp('posX', start.posX - ((e.clientX - start.x) / rect.width) * k)),
            posY: Math.round(clamp('posY', start.posY - ((e.clientY - start.y) / rect.height) * k)),
          });
        },
        onPointerUp: () => (drag.current = null),
        onPointerCancel: () => (drag.current = null),
      }
    : {};

  async function pick(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setImageError('Escolha uma imagem (JPEG, PNG ou WebP).');
      return;
    }
    setImageError(null);
    setProcessing(true);
    try {
      set('wallpaper', await prepareWallpaper(file));
    } catch (e) {
      setImageError(e instanceof Error ? e.message : 'Não foi possível ler a imagem.');
    } finally {
      setProcessing(false);
    }
  }

  const slider = (key: 'dim' | 'arenaDim' | 'blur' | 'posX' | 'posY' | 'zoom', label: string, format: (v: number) => string) => {
    const r = THEME_RANGES[key];
    return (
      <label className="flex flex-col gap-1 text-sm">
        <span className="flex justify-between text-muted">
          {label}
          <span className="tabular-nums text-text">{format(draft[key])}</span>
        </span>
        <input
          type="range"
          min={r.min}
          max={r.max}
          step={r.step}
          value={draft[key]}
          onChange={(e) => set(key, Number(e.target.value))}
          className="accent-[var(--color-accent)]"
        />
      </label>
    );
  };
  const percent = (v: number) => `${Math.round(v * 100)}%`;

  return (
    <section className="grid gap-6 rounded-xl border border-border bg-surface p-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <h2 className="text-lg font-bold">{isNew ? 'Novo tema' : 'Editar tema'}</h2>

        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Nome</span>
          <input
            value={draft.name}
            maxLength={THEME_LIMITS.nameLength}
            onChange={(e) => set('name', e.target.value)}
            required
            className="rounded-lg bg-bg px-3 py-2 text-text ring-1 ring-border outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm text-muted">Padrão de cores</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {PALETTE_IDS.map((id) => {
              const p = PALETTES[id];
              const checked = draft.palette === id;
              return (
                <label
                  key={id}
                  className={`flex cursor-pointer flex-col gap-1.5 rounded-lg p-2 ring-1 transition-colors ${
                    checked ? 'bg-surface-2 ring-2 ring-accent' : 'ring-border hover:bg-surface-2'
                  }`}
                  title={`Combina com ${p.hint}`}
                >
                  <input type="radio" name="palette" value={id} checked={checked} onChange={() => set('palette', id)} className="sr-only" />
                  <span className="flex h-4 overflow-hidden rounded" aria-hidden>
                    {p.ramp.map((c) => (
                      <span key={c} className="flex-1" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="text-sm font-semibold">{p.name}</span>
                  <span className="text-xs text-muted">{p.hint}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2 text-sm">
          <span className="text-muted">Imagem de fundo</span>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void pick(e.dataTransfer.files[0]);
            }}
            className={`flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center ${
              dragOver ? 'border-accent bg-surface-2' : 'border-border'
            }`}
          >
            {draft.wallpaper ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL ou Blob, já tratada
              <img src={draft.wallpaper} alt="" className="max-h-28 rounded object-contain" />
            ) : (
              <span className="text-muted">Sem imagem: a arena usa o fundo padrão.</span>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={processing}
                className="rounded-lg px-3 py-1.5 ring-1 ring-border hover:bg-surface-2 disabled:opacity-50"
              >
                {processing ? 'Tratando…' : draft.wallpaper ? 'Trocar imagem' : 'Escolher imagem'}
              </button>
              {draft.wallpaper && (
                <button
                  type="button"
                  onClick={() => set('wallpaper', null)}
                  className="rounded-lg px-3 py-1.5 text-muted ring-1 ring-border hover:bg-surface-2 hover:text-text"
                >
                  Remover
                </button>
              )}
            </div>
            <span className="text-xs text-muted">ou arraste uma imagem para cá (reduzida para até 1920 px, WebP)</span>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          {imageError && <p className="text-danger">{imageError}</p>}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.tile} onChange={(e) => set('tile', e.target.checked)} />
            Repetir a imagem (textura) em vez de cobrir a tela
          </label>
        </div>

        {draft.wallpaper && (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 flex w-full items-center justify-between text-sm text-muted">
              Enquadramento da imagem
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...draft,
                    posX: THEME_RANGES.posX.default,
                    posY: THEME_RANGES.posY.default,
                    zoom: THEME_RANGES.zoom.default,
                  })
                }
                className="rounded-md px-2 py-0.5 text-xs text-accent hover:bg-surface-2"
              >
                Centralizar
              </button>
            </legend>
            {slider('posX', 'Horizontal', (v) => `${Math.round(v)}%`)}
            {slider('posY', 'Vertical', (v) => `${Math.round(v)}%`)}
            {slider('zoom', 'Zoom', (v) => `${Math.round(v * 100)}%`)}
            <p className="text-xs text-muted">
              Ou arraste a imagem na prévia, e use a roda do mouse para o zoom. Sem zoom, a imagem só anda no eixo em que
              sobra (o outro já encaixa na tela).
            </p>
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm text-muted">Contraste</legend>
          {slider('dim', 'Escurecer o fundo', percent)}
          {slider('arenaDim', 'Véu do Campo de Batalha', percent)}
          {slider('blur', 'Desfoque atrás do Campo de Batalha', (v) => `${v} px`)}
        </fieldset>

        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm text-muted hover:bg-surface-2 hover:text-text"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving || processing}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg hover:bg-accent-strong disabled:opacity-50"
          >
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>

      <div className="flex flex-col gap-2 lg:sticky lg:top-4 lg:self-start">
        <span className="text-sm text-muted">Prévia</span>
        <div
          ref={previewRef}
          {...framingHandlers}
          className={hasWallpaper ? 'cursor-grab touch-none active:cursor-grabbing' : undefined}
          title={hasWallpaper ? 'Arraste para mover a imagem; roda do mouse para o zoom' : undefined}
        >
          <ThemePreview theme={draft} />
        </div>
        <p className="text-xs text-muted">
          A paleta muda as costas das cartas, os botões, os brilhos e as suas zonas; as cores neutras e o vidro escuro das
          zonas ficam iguais, para tudo continuar legível sobre qualquer imagem.
        </p>
      </div>
    </section>
  );
}
