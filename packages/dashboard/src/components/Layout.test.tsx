// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Layout } from './Layout';

describe('Layout', () => {
  it('shows loading state', () => {
    render(
      <Layout title="Overview" loading>
        <div>Body</div>
      </Layout>
    );

    expect(screen.getByText('Loading data...')).toBeInTheDocument();
  });

  it('shows error state', () => {
    render(
      <Layout title="Overview" error="Failed to load">
        <div>Body</div>
      </Layout>
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load');
  });
});
