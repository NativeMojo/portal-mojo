import { useState } from 'react';
import { Select, type ComboValue } from 'portal-mojo/ui';

export function SelectDemo() {
    const [section, setSection] = useState<ComboValue>('overview');
    return <div style={{ maxWidth: 420 }}>
        <label htmlFor="select-section">Kiosk section</label>
        <Select id="select-section" value={section} onChange={setSection} options={[
            { value: 'overview', label: 'Overview' },
            { value: 'screens', label: 'Screens' },
            { value: 'camera', label: 'Camera', disabled: true },
            { value: 7, label: 'Numeric option', description: 'The committed value stays a number.' },
        ]} />
        <p>Selected: {String(section)} ({typeof section})</p>
        <Select aria-label="Disabled section" value="overview" disabled options={['overview', 'screens']} onChange={() => {}} />
    </div>;
}
