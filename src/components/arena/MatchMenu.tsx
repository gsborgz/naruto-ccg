'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { themeActions, useActiveThemeId, useThemes } from '@/lib/themes/client';

/**
 * Menu "Partida ▾" do cabeçalho durante a partida (salas e Jogar sozinho): junta o tema, as opções e as ações que
 * não são usadas a todo momento (nova partida, encerrar, sair, desistir), para o cabeçalho não ficar cheio de botões.
 * Em tela cheia (sem cabeçalho), o mesmo conteúdo vai solto para o menu ⋯ da arena (`MatchMenuItems`).
 */
export function MatchMenu({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`rounded-lg px-3 py-2 text-sm ring-1 ring-border hover:bg-surface-2 hover:text-text disabled:opacity-50 ${
          open ? 'bg-surface-2 text-text' : 'text-muted'
        }`}
      >
        Partida <span aria-hidden>▾</span>
      </button>
      {open && (
        <div
          role="menu"
          // Fecha depois de escolher uma ação (botões); o seletor de tema e as caixas de opção mantêm o menu aberto.
          onClick={(e) => (e.target as HTMLElement).closest('button[data-menu-action]') && setOpen(false)}
          className="absolute right-0 top-full z-50 mt-2 flex w-64 flex-col gap-1 rounded-xl bg-surface p-2 shadow-lg ring-1 ring-border"
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Uma ação do menu (linha inteira). `danger` deixa em vermelho ao passar o mouse (desistir, sair). */
export function MenuAction({
  onClick,
  disabled,
  danger,
  title,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-menu-action
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded-md px-3 py-2 text-left text-sm text-muted disabled:opacity-50 ${
        danger ? 'hover:bg-danger/15 hover:text-danger' : 'hover:bg-surface-2 hover:text-text'
      }`}
    >
      {children}
    </button>
  );
}

/** Uma opção liga/desliga do menu. */
export function MenuToggle({
  checked,
  onChange,
  title,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <label
      title={title}
      className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-text"
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export function MenuDivider() {
  return <hr className="my-1 border-border" />;
}

/**
 * Tema da arena dentro do menu: o seletor (a escolha é deste jogador, na conta dele; o oponente continua com o dele)
 * e o link para cadastrar e editar temas (/temas).
 */
export function MenuTheme({ disabled }: { disabled?: boolean }) {
  const themes = useThemes();
  const active = useActiveThemeId();
  return (
    <div className="flex flex-col gap-1 px-3 py-1">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>🎨 Tema da arena</span>
        <Link href="/temas" className="text-accent hover:underline" title="Cadastrar e editar temas">
          Editar temas
        </Link>
      </div>
      <select
        aria-label="Tema da arena"
        value={active ?? ''}
        onChange={(e) => void themeActions.use(e.target.value || null)}
        disabled={disabled || !themes}
        className="w-full rounded-md bg-bg px-2 py-1.5 text-sm text-text outline-none ring-1 ring-border hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
      >
        <option value="">Padrão</option>
        {themes?.map(({ theme, author, mine }) => (
          <option key={theme.id} value={theme.id}>
            {theme.name}
            {!mine && author ? ` · ${author}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}
