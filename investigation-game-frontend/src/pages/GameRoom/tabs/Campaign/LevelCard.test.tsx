import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LevelCard from './LevelCard';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback ?? 'Location survey' }) }));

describe('LevelCard', () => {
  it('exposes selection and activates once through its single button', () => {
    const onSelect = vi.fn();
    render(<LevelCard status="actionable" isSelected displayTitle="Lead" onSelect={onSelect} />);
    const button = screen.getByRole('button', { pressed: true });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
  it.each(['undiscovered', 'actionable'] as const)('blocks unavailable %s leads', status => {
    const onSelect = vi.fn();
    render(<LevelCard status={status} disabled={status === 'actionable'} isSelected={false} displayTitle="Unknown lead" onSelect={onSelect} />);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('keeps gated leads selectable without a warrant badge', () => {
    const onSelect = vi.fn();
    render(<LevelCard status="gated" isSelected={false} displayTitle="Lead" onSelect={onSelect} />);
    expect(screen.queryByText('Warrant required')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Lead/ }));
    expect(onSelect).toHaveBeenCalledOnce();
  });
  it.each([false, true])('announces completion without visible status text when selected is %s', isSelected => {
    render(<LevelCard status="completed" isSelected={isSelected} displayTitle="Lead" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Completed/ })).toBeEnabled();
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', String(isSelected));
  });
});
