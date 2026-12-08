import { useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent } from 'react';
import { Popover } from './Popover';
import type { ComboOption, ComboValue } from './ComboBox';

export interface SelectProps extends Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'aria-invalid' | 'title' | 'autoFocus' | 'id'> {
    value?: ComboValue | null;
    options: ReadonlyArray<ComboOption | string>;
    onChange: (value: ComboValue, option: ComboOption) => void;
    placeholder?: string;
    disabled?: boolean;
    className?: string;
}

/** A controlled, selection-only combobox. No editable input or search draft.
 * The shared Popover owns outside-click/Escape and native-dialog stacking. */
export function Select({ value, options, onChange, placeholder = 'Select…', disabled = false, className = '', ...aria }: SelectProps) {
    const trigger = useRef<HTMLButtonElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const id = useId();
    const [open, setOpen] = useState(false);
    const [hot, setHot] = useState(-1);
    const [width, setWidth] = useState(0);
    const items = useMemo(() => options.map(o => typeof o === 'string' ? { value: o, label: o } : o), [options]);
    const selected = items.findIndex(o => value != null && String(o.value) === String(value));
    const enabled = items.map((o, index) => o.disabled ? -1 : index).filter(index => index >= 0);
    const visible = open && !disabled;

    useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
    useEffect(() => {
        if (visible) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
    }, [visible, hot]);
    useEffect(() => {
        if (value != null && selected < 0) console.warn('Select: value has no matching option', value);
    }, [value, selected]);

    const show = (last = false) => {
        if (disabled) return;
        setWidth(trigger.current?.getBoundingClientRect().width ?? 0);
        setHot(selected >= 0 && !items[selected].disabled ? selected : (last ? enabled.at(-1) : enabled[0]) ?? -1);
        setOpen(true);
    };
    const commit = (index: number) => {
        const option = items[index];
        if (disabled || !option || option.disabled) return;
        setOpen(false);
        trigger.current?.focus();
        if (String(value) !== String(option.value) || value == null) onChange(option.value, option);
    };
    const keydown = (event: KeyboardEvent<HTMLButtonElement>) => {
        const key = event.key;
        if (key === 'Tab') { setOpen(false); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) return;
        event.preventDefault();
        if (!visible) {
            show(key === 'ArrowUp' || key === 'End');
            if (key === 'Home' || key === 'End') setHot((key === 'Home' ? enabled[0] : enabled.at(-1)) ?? -1);
            return;
        }
        if (key === 'Enter' || key === ' ') { commit(hot); return; }
        if (key === 'Home' || key === 'End') { setHot((key === 'Home' ? enabled[0] : enabled.at(-1)) ?? -1); return; }
        const position = enabled.indexOf(hot);
        setHot(enabled[(position + (key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length] ?? -1);
    };
    return <div className={`mojo-select ${className}`}>
        <button {...aria} ref={trigger} type="button" className="mojo-select-trigger" disabled={disabled}
            role="combobox" aria-haspopup="listbox" aria-expanded={visible} aria-controls={visible ? `${id}-list` : undefined}
            aria-activedescendant={visible && hot >= 0 ? `${id}-${hot}` : undefined}
            onKeyDown={keydown} onClick={() => visible ? setOpen(false) : show()}>
            <span>{selected >= 0 ? items[selected].label : value == null ? placeholder : String(value)}</span>
            <i className="bi bi-chevron-down" aria-hidden="true" />
        </button>
        <Popover anchorRef={trigger} open={visible} onClose={() => setOpen(false)} className="mojo-select-pop" style={{ width }}>
            <div ref={list} id={`${id}-list`} role="listbox" aria-label={aria['aria-label']} aria-labelledby={aria['aria-labelledby']}>
                {items.map((option, index) => <div key={String(option.value)} id={`${id}-${index}`} role="option"
                    className="mojo-select-option" aria-selected={selected === index} aria-disabled={option.disabled || undefined}
                    data-value={String(option.value)} data-active={hot === index} onMouseDown={event => event.preventDefault()}
                    onMouseMove={() => { if (!option.disabled) setHot(index); }} onClick={() => commit(index)}>
                    <span><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span>
                    {selected === index && <i className="bi bi-check2" aria-hidden="true" />}
                </div>)}
                {!items.length && <div className="mojo-select-empty">No options</div>}
            </div>
        </Popover>
    </div>;
}
