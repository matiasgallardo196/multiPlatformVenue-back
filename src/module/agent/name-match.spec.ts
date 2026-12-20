import { rankByName } from './name-match';

const people = [
  { id: 'smyth', name: 'John', lastName: 'Smyth', nickname: null },
  { id: 'smith', name: 'John', lastName: 'Smith', nickname: 'Johnny' },
  { id: 'perez', name: 'José', lastName: 'Pérez', nickname: 'Pepe' },
  { id: 'obrien', name: 'Robert', lastName: "O'Brien", nickname: null },
  { id: 'empty', name: null, lastName: null, nickname: null },
];
const find = (q: string) => rankByName(people, q).map((r) => [r.person.id, r.match]);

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

  it('todas las palabras tienen que coincidir', () => {
    expect(find('john perez')).toEqual([]);
    expect(find('¿?')).toEqual([]);
  });
});
