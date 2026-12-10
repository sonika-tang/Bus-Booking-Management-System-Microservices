import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from './ConfirmDialog.jsx';
import { ErrorMessage } from './ErrorMessage.jsx';
import { FormField } from './FormField.jsx';
import { Icon } from './Icon.jsx';
import { SelectField } from './SelectField.jsx';
import { Notice } from './Notice.jsx';
import { StatusBadge } from './StatusBadge.jsx';
import { ApiError } from '../api/ApiError.js';

const wrap = render;

describe('ErrorMessage', () => {
  it('shows the error-code title and the API message, keeping the request ID out of sight', () => {
    const error = new ApiError({
      status: 409,
      code: 'BOOKING_NOT_CANCELLABLE',
      message: 'This booking cannot be cancelled.',
      requestId: 'req-42',
    });
    wrap(<ErrorMessage error={error} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('This booking cannot be cancelled');
    expect(alert).toHaveTextContent('This booking cannot be cancelled.');
    expect(alert).not.toHaveTextContent('req-42');
    expect(alert).not.toHaveTextContent(/support reference/i);
    expect(alert).toHaveAttribute('data-request-id', 'req-42');
  });

  it('lists validation fields when asked', () => {
    const error = new ApiError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid input.',
      details: { email: 'Required.' },
    });
    wrap(<ErrorMessage error={error} showFields />);
    expect(screen.getByRole('alert')).toHaveTextContent('email: Required.');
  });

  it('offers a retry button', async () => {
    const onRetry = vi.fn();
    wrap(
      <ErrorMessage error={new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Offline' })} onRetry={onRetry} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('FormField', () => {
  it('links the label, hint and error to the input', () => {
    wrap(<FormField label="Email" name="email" hint="We never share it." error="Required." />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Required.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows and hides a revealable password with an accessible toggle', async () => {
    wrap(<FormField label="Confirm password" name="confirm" type="password" revealable defaultValue="secret-pass" />);
    const input = screen.getByLabelText('Confirm password');
    const toggle = screen.getByRole('button', { name: 'Show confirm password' });
    expect(toggle).toHaveAttribute('type', 'button'); // never submits the form
    expect(toggle).toHaveAttribute('aria-controls', input.id);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(input).toHaveAttribute('type', 'password');

    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('secret-pass');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'password');
  });

  it('disables the toggle with the input', () => {
    wrap(<FormField label="Password" name="password" type="password" revealable disabled />);
    expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled();
  });
});

describe('SelectField', () => {
  const CITIES = ['Battambang', 'Phnom Penh', 'Siem Reap'];

  it('is a labelled dropdown with string options and a placeholder', () => {
    wrap(<SelectField label="Departure" name="origin" options={CITIES} placeholder="Choose a city" defaultValue="" />);
    const select = screen.getByRole('combobox', { name: 'Departure' });
    expect(select).toHaveAttribute('name', 'origin');
    expect(select).toHaveClass('field__input', 'field__select');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose a city', ...CITIES]);
    // The placeholder shows first but cannot be picked again.
    expect(select).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Choose a city' })).toBeDisabled();
  });

  it('accepts { value, label, disabled } options', () => {
    wrap(
      <SelectField
        label="Destination"
        defaultValue="sr"
        options={[
          { value: 'pp', label: 'Phnom Penh', disabled: true },
          { value: 'sr', label: 'Siem Reap' },
        ]}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveValue('sr');
    expect(screen.getByRole('option', { name: 'Phnom Penh' })).toBeDisabled();
  });

  it('works as a controlled field: onChange gets the name and the chosen value', async () => {
    const changes = [];
    function Controlled() {
      const [value, setValue] = useState('');
      return (
        <SelectField
          label="Departure"
          name="origin"
          options={CITIES}
          placeholder="Choose a city"
          value={value}
          onChange={(event) => {
            changes.push([event.target.name, event.target.value]);
            setValue(event.target.value);
          }}
        />
      );
    }
    wrap(<Controlled />);
    const select = screen.getByRole('combobox', { name: 'Departure' });
    await userEvent.selectOptions(select, 'Siem Reap');
    expect(changes).toEqual([['origin', 'Siem Reap']]);
    expect(select).toHaveValue('Siem Reap');
  });

  // A native <select>: the browser gives it arrow-key, type-ahead and screen-reader support
  // (jsdom does not simulate those keys, so this checks it is a real, reachable select).
  it('is a native select reached with the Tab key', async () => {
    wrap(<SelectField label="Departure" options={CITIES} defaultValue="Battambang" />);
    const select = screen.getByRole('combobox', { name: 'Departure' });
    expect(select.tagName).toBe('SELECT');
    await userEvent.tab();
    expect(select).toHaveFocus();
  });

  it('links the hint to the dropdown', () => {
    wrap(<SelectField label="Departure" options={CITIES} hint="Where your trip starts." />);
    const select = screen.getByRole('combobox', { name: 'Departure' });
    expect(select).toHaveAccessibleDescription('Where your trip starts.');
    expect(select).not.toHaveAttribute('aria-invalid');
  });

  it('shows the error in place of the hint and marks the dropdown invalid', () => {
    const { container } = wrap(
      <SelectField label="Destination" options={CITIES} hint="Where you are going." error="Choose a destination." />,
    );
    const select = screen.getByRole('combobox', { name: 'Destination' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choose a destination.');
    expect(screen.queryByText('Where you are going.')).not.toBeInTheDocument();
    expect(container.firstChild).toHaveClass('field', 'field--invalid');
  });

  it('can be disabled, for example while the cities load', () => {
    wrap(<SelectField label="Departure" options={[]} placeholder="Loading cities…" defaultValue="" disabled />);
    expect(screen.getByRole('combobox', { name: 'Departure' })).toBeDisabled();
  });

  it('uses the given id, so a page can point to the field', () => {
    wrap(<SelectField id="trip-origin" label="Departure" options={CITIES} error="Required." />);
    const select = screen.getByLabelText('Departure');
    expect(select).toHaveAttribute('id', 'trip-origin');
    expect(select).toHaveAttribute('aria-describedby', 'trip-origin-error');
  });
});

describe('Icon', () => {
  // The exact paths drawn in the Domnaer mockup (swap: top arrow points left, bottom arrow right).
  it.each([
    ['search', 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4'],
    ['swap', 'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7'],
    ['arrowRight', 'M5 12h14M13 6l6 6-6 6'],
    [
      'wheel',
      'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM3.5 10.5l6.6 1M13.9 11.5l6.6-1M12 14v7',
    ],
    ['clock', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2'],
  ])('draws the %s icon as in the mockup', (name, path) => {
    const { container } = wrap(<Icon name={name} />);
    expect(container.querySelector('path')).toHaveAttribute('d', path);
  });

  it('draws a decorative line icon in the design-system style', () => {
    const { container } = wrap(<Icon name="search" size={20} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('stroke-width', '1.8');
    expect(svg).toHaveAttribute('stroke-linecap', 'round');
    expect(svg).toHaveAttribute('width', '20');
  });
});

describe('ConfirmDialog', () => {
  const setup = (props = {}) => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    wrap(
      <ConfirmDialog
        open
        title="Cancel this booking?"
        confirmLabel="Yes"
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...props}
      >
        <p>No refund.</p>
      </ConfirmDialog>,
    );
    return { onConfirm, onCancel };
  };

  it('confirms only from the confirm button and focuses cancel first', async () => {
    const { onConfirm, onCancel } = setup();
    const dialog = screen.getByRole('alertdialog', { name: 'Cancel this booking?' });
    expect(dialog).toHaveTextContent('No refund.');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels with Escape', async () => {
    const { onCancel } = setup();
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalled();
  });

  it('cannot be dismissed while busy', async () => {
    const { onCancel } = setup({ busy: true });
    await userEvent.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Yes' })).toBeDisabled();
  });

  it('renders nothing when closed', () => {
    wrap(<ConfirmDialog open={false} title="Hidden" confirmLabel="Yes" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('keeps focus inside while busy, when both buttons are disabled', async () => {
    setup({ busy: true });
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveFocus();
    await userEvent.tab();
    expect(dialog).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(dialog).toHaveFocus();
  });
});

describe('ConfirmDialog keyboard focus', () => {
  // A page with controls around the button that opens the dialog, like the real pages.
  function Page({ body = null, removeOpenerOnConfirm = false }) {
    const [open, setOpen] = useState(false);
    const [openerGone, setOpenerGone] = useState(false);
    return (
      <>
        <main id="main-content" tabIndex={-1}>
          <button type="button">Before</button>
          {!openerGone && (
            <button type="button" onClick={() => setOpen(true)}>
              Open dialog
            </button>
          )}
          <button type="button">After</button>
        </main>
        <ConfirmDialog
          open={open}
          title="Cancel this trip?"
          confirmLabel="Yes"
          cancelLabel="Keep"
          onConfirm={() => {
            if (removeOpenerOnConfirm) setOpenerGone(true);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        >
          {body}
        </ConfirmDialog>
      </>
    );
  }
  const openWithKeyboard = async () => {
    screen.getByRole('button', { name: 'Open dialog' }).focus();
    await userEvent.keyboard('{Enter}');
    return screen.getByRole('alertdialog', { name: 'Cancel this trip?' });
  };

  it('starts on the safe button, and Tab / Shift+Tab never leave the dialog', async () => {
    wrap(<Page />);
    await openWithKeyboard();
    const keep = screen.getByRole('button', { name: 'Keep' });
    const yes = screen.getByRole('button', { name: 'Yes' });
    expect(keep).toHaveFocus();
    await userEvent.tab();
    expect(yes).toHaveFocus();
    await userEvent.tab(); // last -> first, not "After"
    expect(keep).toHaveFocus();
    await userEvent.tab({ shift: true }); // first -> last, not "Before"
    expect(yes).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(keep).toHaveFocus();
  });

  it('includes controls inside the message in the cycle', async () => {
    wrap(<Page body={<a href="#details">Details</a>} />);
    await openWithKeyboard();
    const details = screen.getByRole('link', { name: 'Details' });
    await userEvent.tab({ shift: true }); // from Keep back to the link in the message
    expect(details).toHaveFocus();
    await userEvent.tab({ shift: true }); // first -> last
    expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus();
    await userEvent.tab(); // last -> first
    expect(details).toHaveFocus();
  });

  it('gives focus back to the button that opened it, after Escape or the cancel button', async () => {
    wrap(<Page />);
    const opener = screen.getByRole('button', { name: 'Open dialog' });
    await openWithKeyboard();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();

    await openWithKeyboard();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(opener).toHaveFocus();
  });

  it('moves focus to the main content when the opener is gone after confirming', async () => {
    wrap(<Page removeOpenerOnConfirm />);
    await openWithKeyboard();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(screen.queryByRole('button', { name: 'Open dialog' })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });
});

describe('StatusBadge', () => {
  it('labels booking statuses in words, with a decorative dot', () => {
    wrap(<StatusBadge status="PENDING_PAYMENT" />);
    const badge = screen.getByText('Pending payment');
    expect(badge).toHaveClass('badge', 'badge--warning');
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('●');
  });

  it('uses each kind of status its own colours', () => {
    wrap(
      <>
        <StatusBadge status="CANCELLED" />
        <StatusBadge kind="trip" status="CANCELLED" />
        <StatusBadge kind="payment" status="PENDING" />
      </>,
    );
    const [booking, trip] = screen.getAllByText('Cancelled');
    expect(booking).toHaveClass('badge--neutral');
    expect(trip).toHaveClass('badge--danger');
    expect(trip.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText('Waiting for payment')).toHaveClass('badge--info');
  });

  it('shows an unknown status as it is', () => {
    wrap(<StatusBadge status="SOMETHING_NEW" />);
    expect(screen.getByText('SOMETHING_NEW')).toHaveClass('badge--neutral');
  });
});

describe('Notice', () => {
  it('is a status message by default and an alert when it is a warning', () => {
    wrap(
      <>
        <Notice title="Saved">All good.</Notice>
        <Notice tone="warning" title="Careful" />
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('SavedAll good.');
    expect(screen.getByRole('alert')).toHaveTextContent('Careful');
  });
});
