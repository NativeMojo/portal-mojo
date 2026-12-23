import type { ReactNode } from 'react';

/** Lets a header or an amount wrap, so that a table fits on a phone. */
export const NUM = 'num whitespace-normal!';

export function Message({ icon, title, detail, alert, children }: { icon: string; title: string; detail: string; alert?: boolean; children?: ReactNode }) {
    return <div className="panel"><div className="empty-state" role={alert ? 'alert' : undefined}>
        <i className={`bi ${icon}`} aria-hidden="true" /><h3>{title}</h3><p>{detail}</p>{children}
    </div></div>;
}
