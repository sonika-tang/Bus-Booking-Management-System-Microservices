import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from './ConfirmDialog.jsx';
import { ErrorMessage } from './ErrorMessage.jsx';
import { FormField } from './FormField.jsx';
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
