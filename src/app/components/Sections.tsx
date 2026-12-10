import type { TFunction } from 'i18next';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { effectiveDefault } from '../../core/chip';
import type { Area, Dataset, Lang, Setting, Usermod, Value } from '../../core/types';
import { severity, targetKey, type Finding, type Target } from '../../core/validate';
import { hacks } from '../data';
import { useDerived, usermodOn, type Derived } from '../derived';
import { getStore, useStore } from '../store';
import { chipLabel, findingText, rowId, tx } from '../texts';
import { Control } from './Control';

/** left column: search and the areas with options, usermods, hacks, expert lines and the env preview */
export function Sections({ open, setOpen }: { open: Set<string>; setOpen: (s: Set<string>) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const d = useDerived();
  const cfg = useStore((s) => s.cfg);
  const mcu = useStore((s) => s.mcu);
  const datasetState = useStore((s) => s.dataset);
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const ds = d.ds;

  const byTarget = useMemo(() => {
    const m = new Map<string, Finding>();
    for (const f of d.findings) if (!m.has(targetKey(f.target))) m.set(targetKey(f.target), f);
    return m;
  }, [d.findings]);

  // macros known to be defined: for the default values that depend on them
  const flags = useMemo(() => {
    const s = new Set(d.baseDefines.keys());
    for (const [k, v] of Object.entries(cfg.options)) if (v === true) s.add(k);
    return s;
  }, [d.baseDefines, cfg.options]);

  if (!ds)
    return (
      <p className="text-body-secondary" aria-busy={datasetState.status === 'loading'}>
        {datasetState.status === 'error' ? t('app.sec.datasetError') : t('app.head.loading')}
      </p>
    );

  const text = (s: { label: Text2; help?: Text2 | undefined; id: string }, extra = '') =>
    `${s.label.de} ${s.label.en} ${s.help?.de ?? ''} ${s.help?.en ?? ''} ${s.id} ${extra}`.toLowerCase();
  const matches = (s: { label: Text2; help?: Text2 | undefined; id: string }, extra = '') => !query || text(s, extra).includes(query);
  const toggle = (id: string, isOpen: boolean) => {
    const n = new Set(open);
    if (isOpen) n.add(id);
    else n.delete(id);
    setOpen(n);
  };

  const ctx: RowCtx = { d, ds, lang, mcu, flags, byTarget, query };
  let hits = 0;
  const areas: ReactNode[] = [];
  for (const area of ds.areas) {
    if (area.id === 'usermods') continue;
    const items = ds.options.filter((o) => o.area === area.id);
    const shown = items.filter((o) => matches(o));
    hits += query ? shown.length : 0;
    if (!items.length || (query && !shown.length)) continue;
    const nChg = items.filter((o) => cfg.options[o.id] !== undefined).length;
    const nWarn = items.filter((o) => byTarget.has(targetKey({ kind: 'option', id: o.id }))).length;
    areas.push(
      <Section
        key={area.id}
        id={area.id}
        title={tx(area.label, lang)}
        open={!!query || open.has(area.id)}
        onToggle={toggle}
        count={items.length}
        changed={nChg}
        warn={nWarn}
      >
        {groupsOf(area, shown, (o) => o.group).map(([g, list]) => (
          <div key={g?.id ?? '-'}>
            {g && <div className="sub">{tx(g.label, lang)}</div>}
            {list.map((o) => (
              <OptionRow
                key={o.id}
                s={o}
                target={{ kind: 'option', id: o.id }}
                value={cfg.options[o.id]}
                onChange={(v) => getStore().setOption(o.id, v)}
                ctx={ctx}
              />
            ))}
          </div>
        ))}
      </Section>,
    );
  }

  // usermods, by category (CMP-09)
  const umArea = ds.areas.find((a) => a.id === 'usermods');
  const umShown = ds.usermods.filter((u) =>
    matches(u, `${u.folder ?? ''} ${(u.flags ?? []).join(' ')} ${u.defines.map((x) => text(x)).join(' ')}`),
  );
  hits += query ? umShown.length : 0;
  const umChg = ds.usermods.filter((u) => cfg.usermods[u.id]?.add || cfg.removeUsermods.includes(u.id)).length;
  const umWarn = ds.usermods.filter(
    (u) =>
      byTarget.has(targetKey({ kind: 'usermod', id: u.id })) ||
      u.defines.some((x) => byTarget.has(targetKey({ kind: 'define', usermod: u.id, id: x.id }))),
  ).length;
  const methodNote = ds.usermods.some((u) => u.method === 'custom_usermods') ? t('app.sec.umNew') : t('app.sec.umOld');

  // hacks (CMP-15)
  const hackShown = hacks.filter(
    (h) => !query || `${h.label.de} ${h.label.en} ${h.tooltip?.de ?? ''} ${h.tooltip?.en ?? ''}`.toLowerCase().includes(query),
  );
  hits += query ? hackShown.length : 0;

  return (
    <>
      <div className="search">
        <input
          type="search"
          className="form-control"
          placeholder={t('app.sec.searchPlaceholder')}
          aria-label={t('app.sec.searchAria')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="d-flex justify-content-between mt-1 small text-body-secondary">
          <span aria-live="polite">{query ? t('app.sec.hits', { count: hits }) : ''}</span>
          <span>
            <button
              type="button"
              className="btn btn-link btn-sm p-0 align-baseline"
              onClick={() => setOpen(new Set([...ds.areas.map((a) => a.id), 'hacks']))}
            >
              {t('app.sec.openAll')}
            </button>{' '}
            ·{' '}
            <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setOpen(new Set())}>
              {t('app.sec.closeAll')}
            </button>
          </span>
        </div>
      </div>

      {areas}

      {umArea && (!query || umShown.length > 0) && (
        <Section
          id="usermods"
          title={tx(umArea.label, lang)}
          open={!!query || open.has('usermods')}
          onToggle={toggle}
          count={ds.usermods.length}
          changed={umChg}
          warn={umWarn}
          changedKey="app.sec.chosen"
        >
          <p className="note mb-1">{methodNote}</p>
          {d.base.all && <p className="note mb-1">{t('app.sec.baseAll')}</p>}
          {groupsOf(umArea, umShown, (u) => u.category).map(([g, list]) => (
            <div key={g?.id ?? '-'}>
              {g && <div className="sub">{tx(g.label, lang)}</div>}
              {list.map((u) => (
                <UsermodRow key={u.id} um={u} ctx={ctx} />
              ))}
            </div>
          ))}
        </Section>
      )}

      {(!query || hackShown.length > 0) && (
        <Section
          id="hacks"
          title={t('app.sec.hacks')}
          open={!!query || open.has('hacks')}
          onToggle={toggle}
          count={hacks.length}
          changed={cfg.hacks.length}
          warn={0}
        >
          <p className="note mb-1">{t('app.sec.hacksNote')}</p>
          {hackShown.map((h) => (
            <div key={h.id} className="opt bool" id={rowId({ kind: 'hack', id: h.id })}>
              <div>
                <div className="name">{tx(h.label, lang)}</div>
                {h.tooltip && <div className="help">{tx(h.tooltip, lang)}</div>}
              </div>
              <div className="form-check form-switch m-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  id={`hack-${h.id}`}
                  checked={cfg.hacks.includes(h.id)}
                  onChange={(e) => getStore().setHack(h.id, e.target.checked)}
                  aria-label={tx(h.label, lang)}
                />
              </div>
            </div>
          ))}
        </Section>
      )}

      {query && hits === 0 && <p className="text-body-secondary">{t('app.sec.noHits', { q: q.trim() })}</p>}

      <Expert />
      <Preview d={d} />
    </>
  );
}

type Text2 = { de: string; en: string };

interface RowCtx {
  d: Derived;
  ds: Dataset;
  lang: Lang;
  mcu: string | undefined;
  flags: Set<string>;
  byTarget: Map<string, Finding>;
  query: string;
}

type Group = NonNullable<Area['groups']>[number];

function groupsOf<T>(area: Area, items: T[], key: (x: T) => string | undefined) {
  const out: [Group | undefined, T[]][] = [];
  const ungrouped = items.filter((i) => !key(i) || !area.groups?.some((g) => g.id === key(i)));
  if (ungrouped.length) out.push([undefined, ungrouped]);
  for (const g of area.groups ?? []) {
    const list = items.filter((i) => key(i) === g.id);
    if (list.length) out.push([g, list]);
  }
  return out;
}

function Section({
  id,
  title,
  open,
  onToggle,
  count,
  changed,
  warn,
  children,
  changedKey = 'app.sec.changed',
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: (id: string, open: boolean) => void;
  count: number;
  changed: number;
  warn: number;
  children: ReactNode;
  changedKey?: string;
}) {
  const { t } = useTranslation();
  return (
    <details
      className="sec"
      data-sec={id}
      open={open}
      onToggle={(e) => (e.currentTarget.open !== open ? onToggle(id, e.currentTarget.open) : undefined)}
    >
      <summary>
        {title}
        <span className="ms-auto d-flex gap-1">
          {warn > 0 && <span className="count warn">⚠ {warn}</span>}
          {changed > 0 && <span className="count">{t(changedKey, { count: changed })}</span>}
          <span className="badge-soft">{count}</span>
        </span>
      </summary>
      {open && <div className="body">{children}</div>}
    </details>
  );
}

function Badges({ s, mcu }: { s: { chips?: string[] | undefined }; mcu: string | undefined }) {
  const { t } = useTranslation();
  if (!s.chips?.length) return null;
  const off = mcu !== undefined && !s.chips.includes(mcu);
  return <span className={`badge-soft${off ? ' off' : ''}`}> {t('app.opt.only', { chips: s.chips.map(chipLabel).join('/') })}</span>;
}

function HelpToggle({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <>
      <button
        type="button"
        className="info"
        aria-expanded={show}
        aria-controls={id}
        aria-label={t('app.opt.help')}
        onClick={() => setShow(!show)}
      >
        i
      </button>
      {show && (
        <span className="help-pop" id={id}>
          {children}
        </span>
      )}
    </>
  );
}

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

function placeholderOf(s: Setting, ctx: RowCtx, t: TFunction): string {
  const baseVal = ctx.d.baseDefines.get(s.id);
  if (baseVal !== undefined) return t('app.opt.fromBase', { value: baseVal || t('app.opt.on') });
  const def = effectiveDefault(s.default, ctx.mcu, ctx.flags);
  if (def) return t('app.opt.default', { value: def.value });
  if (s.default?.length) return t('app.opt.default', { value: [...new Set(s.default.map((x) => x.value))].join(' / ') });
  return t('app.opt.standard');
}

function OptionRow({
  s,
  target,
  value,
  onChange,
  ctx,
}: {
  s: Setting;
  target: Target;
  value: Value | undefined;
  onChange: (v: Value | undefined) => void;
  ctx: RowCtx;
}) {
  const { t } = useTranslation();
  const f = ctx.byTarget.get(targetKey(target));
  const label = tx(s.label, ctx.lang);
  const rid = rowId(target);
  const unit = s.unit ? ` (${s.unit})` : '';
  return (
    <div className={`opt${s.type === 'flag' ? ' bool' : ''}${value !== undefined ? ' changed' : ''}`} id={rid}>
      <div>
        <div className="name">
          <label htmlFor={`${rid}-in`}>
            <Highlight text={label + unit} q={ctx.query} />
          </label>
          <Badges s={s} mcu={ctx.mcu} />
          {s.help && <HelpToggle id={`${rid}-help`}>{tx(s.help, ctx.lang)}</HelpToggle>}
        </div>
        <div className="mono def">
          <Highlight text={s.id} q={ctx.query} />
        </div>
      </div>
      <div>
        <Control s={s} value={value} onChange={onChange} id={`${rid}-in`} label={label} placeholder={placeholderOf(s, ctx, t)} />
      </div>
      {f && (
        <div className={`warnline ${severity(f) === 'danger' ? 'text-danger' : 'text-warning-emphasis'}`} role="status">
          ⚠ {findingText(f, ctx.ds, ctx.lang, t)}
        </div>
      )}
    </div>
  );
}

function UsermodRow({ um, ctx }: { um: Usermod; ctx: RowCtx }) {
  const { t } = useTranslation();
  const cfg = useStore((s) => s.cfg);
  const inBase = ctx.d.base.ids.includes(um.id);
  const on = usermodOn(cfg, ctx.d.base, um);
  const f = ctx.byTarget.get(targetKey({ kind: 'usermod', id: um.id }));
  const label = tx(um.label, ctx.lang);
  const rid = rowId({ kind: 'usermod', id: um.id });
  const showDefs =
    on || (ctx.query !== '' && um.defines.some((x) => `${x.label.de} ${x.label.en} ${x.id}`.toLowerCase().includes(ctx.query)));
  const changed = cfg.usermods[um.id]?.add || cfg.removeUsermods.includes(um.id);
  const locked = inBase && ctx.d.base.all; // "*": single usermods cannot be left out
  const code = um.method === 'custom_usermods' ? (um.folder ?? um.id) : (um.flags ?? []).join(' ');
  return (
    <div className={`opt bool${changed ? ' changed' : ''}`} id={rid}>
      <div>
        <div className="name">
          <label htmlFor={`${rid}-in`}>
            <Highlight text={label} q={ctx.query} />
          </label>
          {inBase && <span className="badge-soft base"> {t('app.um.inBase')}</span>}
          <Badges s={um} mcu={ctx.mcu} />
          {um.help && <HelpToggle id={`${rid}-help`}>{tx(um.help, ctx.lang)}</HelpToggle>}
        </div>
        <div className="mono def">
          <Highlight text={code} q={ctx.query} />
          {um.method === 'flag' && um.folder && (
            <>
              {' · '}
              <Highlight text={um.folder} q={ctx.query} />
            </>
          )}
        </div>
      </div>
      <div className="form-check form-switch m-0">
        <input
          className="form-check-input"
          type="checkbox"
          role="switch"
          id={`${rid}-in`}
          checked={on}
          disabled={locked}
          onChange={(e) => getStore().setUsermod(um.id, e.target.checked, inBase)}
          aria-label={label}
        />
      </div>
      {f && (
        <div className={`warnline ${severity(f) === 'danger' ? 'text-danger' : 'text-warning-emphasis'}`} role="status">
          ⚠ {findingText(f, ctx.ds, ctx.lang, t)}
        </div>
      )}
      {inBase && !on && <div className="warnline text-body-secondary">{t('app.um.leftOut')}</div>}
      {showDefs && (
        <div className="um-defs">
          {um.defines.length ? (
            um.defines.map((x) => (
              <OptionRow
                key={x.id}
                s={x}
                target={{ kind: 'define', usermod: um.id, id: x.id }}
                value={cfg.usermods[um.id]?.values[x.id]}
                onChange={(v) => getStore().setDefine(um.id, x.id, v)}
                ctx={ctx}
              />
            ))
          ) : (
            <div className="note">{t('app.um.noDefines')}</div>
          )}
        </div>
      )}
    </div>
  );
}

function Expert() {
  const { t } = useTranslation();
  const expert = useStore((s) => s.cfg.expert);
  return (
    <details className="sec" id="row-expert">
      <summary>
        {t('app.expert.title')} <span className="badge-soft">{t('app.expert.unchecked')}</span>
      </summary>
      <div className="body">
        <p className="note mb-2">{t('app.expert.note')}</p>
        <label className="lbl mono" htmlFor="xflags">
          build_flags
        </label>
        <textarea
          id="xflags"
          className="form-control form-control-sm mono mb-2"
          rows={2}
          placeholder="-D MY_FLAG=1"
          value={expert.buildFlags}
          onChange={(e) => getStore().setExpert('buildFlags', e.target.value)}
          spellCheck={false}
        />
        <label className="lbl mono" htmlFor="xlibs">
          lib_deps
        </label>
        <textarea
          id="xlibs"
          className="form-control form-control-sm mono"
          rows={2}
          placeholder="https://github.com/…"
          value={expert.libDeps}
          onChange={(e) => getStore().setExpert('libDeps', e.target.value)}
          spellCheck={false}
        />
      </div>
    </details>
  );
}

function Preview({ d }: { d: Derived }) {
  const { t } = useTranslation();
  return (
    <details className="sec" id="env-preview">
      <summary>
        {t('app.preview.title')} <span className="badge-soft">{t('app.preview.checked')}</span>
      </summary>
      <div className="body">
        {d.gen?.skipped.length ? (
          <div className="warnbox small mb-2">{t('app.preview.skipped', { list: d.gen.skipped.join(', ') })}</div>
        ) : null}
        {d.gen?.notes.includes('base-usermods-unknown') && <div className="warnbox small mb-2">{t('app.preview.baseUnknown')}</div>}
        {d.gen?.notes.includes('base-all-usermods') && <div className="warnbox small mb-2">{t('app.preview.baseAll')}</div>}
        <pre className="envtext mono mb-0" data-testid="env-text">
          {d.gen?.text ?? ''}
        </pre>
      </div>
    </details>
  );
}
