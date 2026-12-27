import { describe, expect, test } from 'bun:test'
import { genderFromBio } from '../src/libs/character-links/gender.js'

describe('gender from a biography', () => {
  test('a Gender line wins over pronouns', () => {
    expect(genderFromBio('Gender: Female\nHe fights.')).toBe('Female')
    expect(genderFromBio('__Gender:__ male ♂\n')).toBe('Male')
    expect(genderFromBio('Gender: Non-binary')).toBe('Non-binary')
  })

  test('a Gender line that is no plain answer leaves it empty', () => {
    for (const line of ['Unknown', '?', 'Male (can change to female)'])
      expect(genderFromBio(`Gender: ${line}\nShe sings.`)).toBeNull()
  })

  test('a character who changes bodies stays empty', () => {
    const bio = 'His curse allows him to switch from one corpse to another.'
    expect(genderFromBio(bio)).toBeNull()
  })

  test('pronouns count only when one side appears', () => {
    expect(genderFromBio('She rides. Her spear is long.')).toBe('Female')
    expect(genderFromBio('He rides his horse.')).toBe('Male')
    expect(genderFromBio('He follows her.')).toBeNull()
    expect(genderFromBio('A rider of few words.')).toBeNull()
    expect(genderFromBio(null)).toBeNull()
  })

  test('a gender that is part of the plot stays empty', () => {
    for (const about of [
      'She disguises herself as a boy.',
      'Her gender is a mystery.',
      'He is a crossdresser.',
      'An androgynous fighter; she says little.',
      'She was born a man.',
      'She was assigned male at birth.',
      'After losing she evolves into a female form.',
      'A user who resembles a young girl; she is rash.',
    ])
      expect(genderFromBio(about)).toBeNull()
  })
})
