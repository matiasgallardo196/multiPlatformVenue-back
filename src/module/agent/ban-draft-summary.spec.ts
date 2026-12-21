import { DraftSummaryInput, summarizeDraft } from './ban-draft-summary';

const complete = (): DraftSummaryInput => ({
  data: {
    personId: 'p1',
    incidentNumber: 123,
    startingDate: '2026-12-21',
    endingDate: '2027-06-21',
    motive: ['Physical or verbal assault'],
    otherReasons: 'Punched a patron at the bar after being refused service.',
    incidentReport: 'At about 11 pm John Smith punched a patron at the bar.',
    policeNotified: false,
    placeIds: ['royal'],
  },
  person: { fullName: 'John Smith', nickname: 'Johnny', isNew: false },
  places: [{ id: 'royal', name: 'Royal Hotel' }],
  activeBanPlaceNames: [],
  blockingConflict: null,
  incidentNumberTaken: false,
});

describe('summarizeDraft', () => {
  it('un borrador completo se puede confirmar', () => {
    const r = summarizeDraft(complete());
    expect(r).toMatchObject({
      missing: [],
      problems: [],
      notes: [],
      canConfirm: true,
    });
  });

  it('lista lo que falta con etiquetas legibles', () => {
    const input = complete();
    input.data = { startingDate: '2026-12-21', placeIds: ['royal'] };
    input.person = null;
    const r = summarizeDraft(input);
    expect(r.missing).toEqual([
      'person',
      'incident number',
      'ban end date',
      'reasons',
      'other reasons (what happened)',
      'incident report',
      'whether police were notified',
    ]);
    expect(r.canConfirm).toBe(false);
  });

  it('con policía avisada pide fecha, hora y evento', () => {
    const input = complete();
    input.data.policeNotified = true;
    expect(summarizeDraft(input).missing).toEqual([
      'police notification date',
      'police notification time',
      'police event number',
    ]);
  });

  it('sin locales falta "venues"', () => {
    const input = complete();
    input.data.placeIds = [];
    input.places = [];
    expect(summarizeDraft(input).missing).toEqual(['venues']);
  });

  it('marca problemas que impiden confirmar', () => {
    const input = complete();
    input.data.motive = ['Being rude'];
    input.data.endingDate = '2026-12-01';
    input.incidentNumberTaken = true;
    input.blockingConflict = 'Person already has an active ban in your place.';
    const r = summarizeDraft(input);
    expect(r.problems).toEqual([
      'Unknown reason: Being rude.',
      'The ban end date is before the start date.',
      'Incident number 123 is already used.',
      'Person already has an active ban in your place.',
    ]);
    expect(r.canConfirm).toBe(false);
  });

  it('un local con ban activo queda como nota y se puede confirmar', () => {
    const input = complete();
    input.data.placeIds = ['royal', 'amaroo'];
    input.places = [
      { id: 'royal', name: 'Royal Hotel' },
      { id: 'amaroo', name: 'Amaroo Tavern' },
    ];
    input.activeBanPlaceNames = ['Royal Hotel'];
    const r = summarizeDraft(input);
    expect(r.notes).toEqual([
      'Royal Hotel: already banned there, it will not be added.',
    ]);
    expect(r.canConfirm).toBe(true);
  });

  it('si ya tiene ban en todos los locales elegidos no se puede confirmar', () => {
    const input = complete();
    input.activeBanPlaceNames = ['Royal Hotel'];
    const r = summarizeDraft(input);
    expect(r.problems).toEqual([
      'Already banned at every chosen venue: Royal Hotel.',
    ]);
    expect(r.canConfirm).toBe(false);
  });

  it('un local que no existe es un problema', () => {
    const input = complete();
    input.data.placeIds = ['royal', 'nowhere'];
    expect(summarizeDraft(input).problems).toEqual([
      'Some venues do not exist.',
    ]);
  });

  it('arma el texto en inglés, en orden y con el reporte completo', () => {
    const input = complete();
    input.data.incidentReport = 'x'.repeat(1500);
    input.data.photoUrls = ['a', 'b'];
    const { text } = summarizeDraft(input);
    expect(text.startsWith('BAN DRAFT\n')).toBe(true);
    const order = [
      'Person: John Smith (Johnny)',
      'Incident number: 123',
      'Ban from: 21 December 2026',
      'Ban until: 21 June 2027',
      'Venues: Royal Hotel',
      'Reasons: Physical or verbal assault',
      'Incident report:',
      'x'.repeat(1500),
      'People involved: —',
      'Action taken: —',
      'Police notified: No',
      'Photos: 2 to add',
    ];
    let at = 0;
    for (const part of order) {
      const i = text.indexOf(part, at);
      expect([part, i >= at]).toEqual([part, true]);
      at = i + part.length;
    }
  });

  it('muestra MISSING, persona nueva, policía y notas en el texto', () => {
    const input = complete();
    input.data.incidentNumber = null;
    input.data.newPerson = { name: 'Bob', lastName: 'Lee', gender: 'Male' };
    input.data.personId = null;
    input.person = { fullName: 'Bob Lee', nickname: null, isNew: true };
    input.data.policeNotified = true;
    input.data.policeNotifiedDate = '2026-12-20';
    input.data.policeNotifiedTime = '23:10';
    input.data.policeNotifiedEvent = 'E123';
    const { text } = summarizeDraft(input);
    expect(text).toContain('Person: Bob Lee (new person)');
    expect(text).toContain('Incident number: MISSING');
    expect(text).toContain(
      'Police notified: Yes, 20 December 2026 at 23:10, event E123',
    );
    expect(text).toContain('Photos: none');
  });

  it('los motivos de la lista y las otras razones van en líneas separadas', () => {
    const { text } = summarizeDraft(complete());
    expect(text).toContain('Reasons: Physical or verbal assault\n');
    expect(text).toContain(
      'Other reasons: Punched a patron at the bar after being refused service.\n',
    );
  });

  it('sin otras razones no se puede confirmar', () => {
    const input = complete();
    input.data.otherReasons = '  ';
    const r = summarizeDraft(input);
    expect(r.missing).toEqual(['other reasons (what happened)']);
    expect(r.canConfirm).toBe(false);
    expect(r.text).toContain('Other reasons: MISSING');
  });
});
