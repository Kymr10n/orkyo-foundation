import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemberBadge } from './MemberBadge';

describe('MemberBadge', () => {
  it('names the link for the eye and the pointer', () => {
    render(<MemberBadge />);
    expect(screen.getByText('Member')).toHaveAttribute('title', 'Linked to a workspace account');
  });
});
