import { rankByName } from './name-match';

const people = [
  { id: 'smyth', name: 'John', lastName: 'Smyth', nickname: null },
  { id: 'smith', name: 'John', lastName: 'Smith', nickname: 'Johnny' },
  { id: 'perez', name: 'José', lastName: 'Pérez', nickname: 'Pepe' },
  { id: 'obrien', name: 'Robert', lastName: "O'Brien", nickname: null },
  { id: 'empty', name: null, lastName: null, nickname: null },
  { id: 'binge', name: 'Raymond', lastName: 'Binge', nickname: 'Old Man' },
  { id: 'kathryn', name: 'Kathryn', lastName: 'Moore', nickname: null },
];
const find = (q: string) =>
  rankByName(people, q).map((r) => [r.person.id, r.match]);

describe('rankByName', () => {
  it('pone primero la exacta y después las parecidas', () => {
    expect(find('john smith')).toEqual([
      ['smith', 'exact'],
      ['smyth', 'similar'],
    ]);
  });

  it('ignora acentos, mayúsculas, apóstrofes y orden', () => {
    expect(find('PEREZ jose')).toEqual([['perez', 'exact']]);
    expect(find('robert obrien')).toEqual([['obrien', 'exact']]);
  });

  it('encuentra por apodo, por comienzo del nombre y con errores de tipeo', () => {
    expect(find('pepe')).toEqual([['perez', 'exact']]);
    expect(find('rob')).toEqual([['obrien', 'similar']]);
    expect(find('jhon smiht')[0]).toEqual(['smith', 'similar']);
  });

  it('encuentra nombres que suenan igual aunque se escriban distinto', () => {
    expect(find('catherine')).toEqual([['kathryn', 'similar']]);
    expect(find('katherine moore')).toEqual([['kathryn', 'similar']]);
  });

  it('si nadie coincide en todas las palabras, ofrece a quien coincide bien en alguna', () => {
    // Errores típicos de un audio: una palabra bien y otra mal entendida.
    expect(find('rainbow bin')).toEqual([['binge', 'similar']]);
    expect(find('raymond beat')).toEqual([['binge', 'similar']]);
    expect(find('john perez')).toEqual([
      ['perez', 'similar'],
      ['smyth', 'similar'],
      ['smith', 'similar'],
    ]);
  });

  it('no ofrece coincidencias parciales si alguien coincide en todas las palabras', () => {
    expect(find('john smith').map(([id]) => id)).toEqual(['smith', 'smyth']);
  });

  it('una palabra corta o floja no alcanza para una coincidencia parcial', () => {
    expect(find('jo zzzz')).toEqual([]);
    expect(find('xyzw')).toEqual([]);
    expect(find('¿?')).toEqual([]);
  });
});
