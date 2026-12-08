import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from './ConfirmDialog.jsx';
import { ErrorMessage } from './ErrorMessage.jsx';
import { ApiError } from '../api/ApiError.js';

const wrap = render;

describe('ErrorMessage', () => {
  it('shows the error-code title, the API message and the request ID', () => {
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
    expect(alert).toHaveTextContent('req-42');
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
