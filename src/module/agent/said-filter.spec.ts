import { dropUnsaid } from './said-filter';

describe('dropUnsaid', () => {
  const story =
    'Tonight around 10:30 pm he threw a glass at the staff on 21/12.';

  it('quita número de incidente y fecha de fin que el usuario no dijo', () => {
    expect(
      dropUnsaid(
        { incidentNumber: 1, endingDate: '2027-06-22', motive: ['x'] },
        story,
      ),
    ).toEqual({ motive: ['x'] });
  });

  it('deja los que el usuario dijo', () => {
    expect(
      dropUnsaid(
        { incidentNumber: 4521, endingDate: '2027-06-22' },
        'incident 4521, ban him for 6 months',
      ),
    ).toEqual({ incidentNumber: 4521, endingDate: '2027-06-22' });
  });

  it('el número tiene que aparecer entero', () => {
    expect(dropUnsaid({ incidentNumber: 45 }, 'incident 4521')).toEqual({});
  });

  it('un número pegado a letras (como el evento de la policía E12345) no cuenta', () => {
    expect(
      dropUnsaid({ incidentNumber: 12345 }, 'police event number E12345'),
    ).toEqual({});
    expect(dropUnsaid({ incidentNumber: 4521 }, 'incident #4521')).toEqual({
      incidentNumber: 4521,
    });
  });

  it.each([
    'por seis meses',
    'for a year',
    'until 1 March',
    'hasta el 1/3/2027',
    'until 2027-03-01',
    'ban him forever',
    'para siempre',
  ])('acepta la fecha de fin con "%s"', (said) => {
    expect(dropUnsaid({ endingDate: '2027-03-01' }, said)).toEqual({
      endingDate: '2027-03-01',
    });
  });

  it('borrar un dato (null) siempre pasa', () => {
    expect(
      dropUnsaid({ endingDate: null, incidentNumber: null }, 'quitá la fecha'),
    ).toEqual({
      endingDate: null,
      incidentNumber: null,
    });
  });

  it('sin mensaje no filtra (llamadas que no vienen del bot)', () => {
    expect(
      dropUnsaid({ incidentNumber: 1, endingDate: '2027-06-22' }, undefined),
    ).toEqual({
      incidentNumber: 1,
      endingDate: '2027-06-22',
    });
  });
});
