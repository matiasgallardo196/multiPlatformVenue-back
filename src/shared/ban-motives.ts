/**
 * Motivos de ban. Misma lista que la web
 * (multiPlatformVenue-front/components/banned/motive-select.tsx): si cambia allá, cambia acá.
 */
export const BAN_MOTIVES = [
  'Underage entry or alcohol attempt',
  'Theft or stealing',
  'Physical or verbal assault',
  'Weapon possession or threat with weapon',
  'Drug use or dealing',
  'Anti-social or aggressive behaviour',
  'Harassment or inappropriate behaviour',
  'Property damage or vandalism',
  'Failure to comply with staff instructions',
  'Bringing alcohol into the venue',
  'Returning while banned or trespassing',
  'Threatening staff or patrons',
  'Incident requiring police intervention',
  'Other serious misconduct',
] as const;

/** En la web, este motivo lleva texto libre: se guarda como "Other serious misconduct: <texto>". */
export const OTHER_MOTIVE = 'Other serious misconduct';

export const isOtherMotive = (motive: string): boolean =>
  motive === OTHER_MOTIVE || motive.startsWith(`${OTHER_MOTIVE}: `);

/** El texto libre de un "Other serious misconduct: <texto>" (vacío si no tiene). */
export const otherMotiveText = (motive: string): string =>
  motive.startsWith(`${OTHER_MOTIVE}: `)
    ? motive.slice(OTHER_MOTIVE.length + 2).trim()
    : '';
