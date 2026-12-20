import { normalizePhone, normalizeTelegramPhone } from './phone.util';

describe('normalizePhone', () => {
  it.each([
    ['+61 412 345 678', '+61412345678'],
    ['0412 345 678', '+61412345678'],
    ['0061412345678', '+61412345678'],
    ['61412345678', '+61412345678'],
    ['+61 (0)412-345-678', '+61412345678'],
    ['+54 9 11 2345-6789', '+5491123456789'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(['', 'abc', '12345', '5491123456789', '+61 412 abc 678'])(
    'rechaza "%s"',
    (raw) => expect(normalizePhone(raw)).toBeNull(),
  );
});

describe('normalizeTelegramPhone', () => {
  it('acepta el número internacional con y sin "+"', () => {
    expect(normalizeTelegramPhone('5491123456789')).toBe('+5491123456789');
    expect(normalizeTelegramPhone('+61412345678')).toBe('+61412345678');
  });
});
