import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../lib/auth';
import { Login } from './login';

function mockApi(fleet: object) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/auth/fleet')) return new Response(JSON.stringify(fleet), { status: 200 });
      return new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401 });
    }),
  );
}

const renderLogin = () =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <Login />
      </AuthProvider>
    </MemoryRouter>,
  );

describe('Login: optional fleet-auth button', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is hidden when the server has it off; the email form is unchanged', async () => {
    mockApi({ enabled: false });
    renderLogin();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/auth/fleet'), expect.anything()));
    expect(screen.queryByText('Sign in with Face ID')).toBeNull();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('links to the sso URL the server gives when enabled, above the email form', async () => {
    mockApi({ enabled: true, ssoUrl: 'https://auth.example/sso?return=x' });
    renderLogin();
    const link = await screen.findByRole('link', { name: 'Sign in with Face ID' });
    expect(link).toHaveAttribute('href', 'https://auth.example/sso?return=x');
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });
});
