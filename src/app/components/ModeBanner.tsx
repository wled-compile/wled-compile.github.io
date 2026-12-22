import { useTranslation } from 'react-i18next';
import type { Lang } from '../../core/types';
import { TICKET_URL } from '../links';
import { useStore } from '../store';

const fmtDate = (s: string, lang: Lang) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? (lang === 'de' ? `${m[3]}.${m[2]}.${m[1]}` : `${m[1]}-${m[2]}-${m[3]}`) : s;
};

/** mode band (CMP-32): public = red outline with shop link, private = green with ticket data (CMP-18) */
export function ModeBanner() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const ticket = useStore((s) => s.ticket);
  const shop = TICKET_URL[lang] ?? TICKET_URL.en;

  if (ticket?.state === 'ok')
    return (
      <div className="mode-banner private mb-2" role="status" data-testid="mode-private">
        🔒 <strong>{t('app.mode.private')}</strong> · {t('app.mode.ticket')} <span className="mono">{ticket.login}</span>{' '}
        {t('app.mode.validUntil', { date: fmtDate(ticket.enddate, lang) })} · {t('app.mode.privateRepo')}
      </div>
    );

  return (
    <>
      {ticket && (
        <div
          className={`mode-banner ${ticket.state === 'checking' ? 'checking' : 'ticket-error'} mb-2`}
          role={ticket.state === 'checking' ? 'status' : 'alert'}
        >
          {ticket.state === 'checking' && <>{t('app.mode.checking')}</>}
          {ticket.state === 'expired' && (
            <>
              {t('app.mode.expired')}{' '}
              <a href={shop} target="_blank" rel="noopener">
                {t('app.mode.buyNew')}
              </a>
            </>
          )}
          {ticket.state === 'error' && (
            <>
              {t('app.mode.invalid')}{' '}
              <a href={shop} target="_blank" rel="noopener">
                {t('app.mode.buyNew')}
              </a>
            </>
          )}
          {ticket.state === 'server-error' && <>{t('app.mode.serverError')}</>}
        </div>
      )}
      <div className="mode-banner public mb-2" data-testid="mode-public">
        🌐 <strong>{t('app.mode.public')}</strong> · {t('app.mode.publicText')} {t('app.mode.ticketWhy')}{' '}
        <a href={shop} target="_blank" rel="noopener">
          {t('app.mode.buy')}
        </a>
      </div>
    </>
  );
}
