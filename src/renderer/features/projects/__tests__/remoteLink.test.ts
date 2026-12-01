import { describe, expect, it } from 'vitest';
import { remoteLink } from '../remoteLink';

/* The project page's remote: linked to its repository's page, never to a remote that is no URL. */

describe('remoteLink', () => {
  it('links an scp-style remote to its repository page', () => {
    expect(remoteLink('git@github.com:octo/app.git')).toEqual({
      href: 'https://github.com/octo/app',
      label: 'octo/app',
    });
  });

  it('links an https remote of a known forge to its page', () => {
    expect(remoteLink('https://github.com/octo/app.git')).toEqual({
      href: 'https://github.com/octo/app',
      label: 'octo/app',
    });
  });

  it('links an unknown host only when the remote is a web URL', () => {
    expect(remoteLink('git@git.example.com:team/app.git')).toEqual({
      href: null,
      label: 'git@git.example.com:team/app',
    });
    expect(remoteLink('https://git.example.com/team/app.git')).toEqual({
      href: 'https://git.example.com/team/app',
      label: 'git.example.com/team/app',
    });
  });

  it('never links or shows an https remote’s userinfo', () => {
    expect(remoteLink('https://me:s3cret@git.example.com/team/app.git/')).toEqual({
      href: 'https://git.example.com/team/app',
      label: 'git.example.com/team/app',
    });
  });
});
