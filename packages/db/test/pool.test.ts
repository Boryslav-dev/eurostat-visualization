import { describe, expect, it } from 'vitest';
import { requiresTls } from '../src/index.ts';

describe('requiresTls', () => {
  it('requires TLS for remote hosts by default', () => {
    expect(requiresTls('postgres://u:p@ep-x.eu-central-1.aws.neon.tech/db')).toBe(true);
    expect(requiresTls('postgres://u:p@db.example.com/db')).toBe(true);
  });
  it('plain TCP for local hosts and explicit opt-out', () => {
    expect(requiresTls('postgres://u:p@localhost:54329/db')).toBe(false);
    expect(requiresTls('postgres://u:p@postgres:5432/db')).toBe(false);
    expect(requiresTls('postgres://u:p@db.example.com/db?sslmode=disable')).toBe(false);
  });
  it('explicit sslmode=require wins for local hosts', () => {
    expect(requiresTls('postgres://u:p@localhost/db?sslmode=require')).toBe(true);
  });
});
