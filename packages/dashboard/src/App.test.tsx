// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

afterEach(() => cleanup());

vi.mock('./pages/OverviewPage', () => ({
  OverviewPage: () => <div>Overview content</div>
}));

vi.mock('./pages/TrendsPage', () => ({
  TrendsPage: () => <div>Trends content</div>
}));

vi.mock('./pages/IssuesPage', () => ({
  IssuesPage: () => <div>Issues content</div>
}));

vi.mock('./pages/PerformancePage', () => ({
  PerformancePage: () => <div>Performance content</div>
}));

vi.mock('./pages/ReposPage', () => ({
  ReposPage: () => <div>Repos content</div>
}));

describe('App', () => {
  it('renders header and overview page by default', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'PRismAI Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Date range filter' })).toBeInTheDocument();
    expect(screen.getByText('Overview content')).toBeInTheDocument();
  });

  it('switches pages when tab buttons are clicked', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Trends' }));
    expect(screen.getByText('Trends content')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Repos' }));
    expect(screen.getByText('Repos content')).toBeInTheDocument();
  });
});
