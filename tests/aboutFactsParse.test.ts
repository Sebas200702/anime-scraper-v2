import { describe, expect, test } from 'bun:test'
import { parseAbout } from '../src/libs/about-facts/parse.js'

const value = (about: string, field: string) =>
  parseAbout(about)[field as 'age']
const ok = (v: string | number) => expect.objectContaining({ value: v })
const skip = (reason: string) => expect.objectContaining({ skip: reason })

describe('parseAbout values', () => {
  test.each([
    ['Age: 17', 'age', '17'],
    ['__Age:__ 17', 'age', '17'],
    ['Age:\t16', 'age', '16'],
    ['Age: 11 years old', 'age', '11'],
    ['Age: 129-years-old', 'age', '129'],
    ['Age: 100+', 'age', '100+'],
    ['Age: 10-12', 'age', '10-12'],
    ['Age: 13–14', 'age', '13-14'],
    ['Age: 1,000', 'age', '1000'],
    ['Height: 165 cm (5\'5")', 'height', 165],
    ['__Height:__ 179cm (5\'10")', 'height', 179],
    ['**Height:** 145 cm (4′9″)', 'height', 145],
    ['Height: 204cm/6\'8", Weight: 115kg/253lbs, Power: 850', 'height', 204],
    ['Height:__ 129.3 cm', 'height', 129],
    ['Height: 1,70m', 'height', 170],
    ['Height: 3.9m', 'height', 390],
    ['Height: 20 m', 'height', 2000],
    ['Height: 100.5 m', 'height', 10050],
    ['Height: 300m', 'height', 30000],
    ['Height: 160 cm / 1.6 m', 'height', 160],
    ['Height: 155㎝', 'height', 155],
    ['Height: 118 cm (roughly 3\'10")', 'height', 118],
    ["Height: 5'9 (177 cm)", 'height', 177],
    ['Height: 1\'10"', 'height', 56],
    ["Height:__ 5'2&quot;", 'height', 157],
    ['Height: 5&#039;3&quot;  Hobbies: sleeping', 'height', 160],
    ['Height: 5 feet, 2 inches', 'height', 157],
    ['Height:__ 133 cm (4\'4½")', 'height', 133],
    ['Weight: 49 kg', 'weight', 49],
    ['Weight: 1,000 kg', 'weight', 1000],
    ['Weight: 4,5t', 'weight', 4500],
    ['Weight: 50,000 t', 'weight', 50_000_000],
    ['Weight: 101 lbs', 'weight', 46],
    ['Weight: 45kg (99lb 3oz)', 'weight', 45],
    ['Weight: 102kg, 224lbs', 'weight', 102],
    ['Height: 157cm (5"2)', 'height', 157],
    ['Height: 160 cm (5\'3")[1]', 'height', 160],
    ['Height: 167cm Three sizes: B93 / W59 / H85', 'height', 167],
    ['Weight: 43kg Bust, Waist, Hips: 83,57,84.', 'weight', 43],
    ['Weight: 64  kg', 'weight', 64],
    ['Blood type: A', 'blood_type', 'A'],
    ['Bloodtype: ab', 'blood_type', 'AB'],
    ['Blood Type: Type B', 'blood_type', 'B'],
    ['Blood Type: O Rh+', 'blood_type', 'O'],
  ])('%s', (about, field, expected) => {
    expect(value(about, field)).toEqual(ok(expected))
  })

  test('one line holding several facts', () => {
    const facts = parseAbout(
      'Age: Unknown Height: 5\'9" Weight: 117 lbs Occupation: Unknown  Grune is'
    )
    expect(facts.age).toEqual(skip('unknown'))
    expect(facts.height).toEqual(ok(175))
    expect(facts.weight).toEqual(ok(53))
  })

  test('a labelled line that starts with another label', () => {
    const facts = parseAbout(
      'Birthplace: Tokyo Height: 166cm Weight: 48kg  type Three sizes: B90'
    )
    expect(facts.height).toEqual(ok(166))
    expect(facts.weight).toEqual(ok(48))
  })

  test('the same value twice is one value', () => {
    expect(value('Height: 150 cm\nHeight: 150cm', 'height')).toEqual(ok(150))
  })

  test('keeps the source line', () => {
    expect(value('Hi: x\n__Age:__ 17\nHe is', 'age')).toEqual({
      value: '17',
      line: '__Age:__ 17',
    })
  })
})

describe('parseAbout skips', () => {
  test.each([
    ['Age: 18 (first season), 19 (third season)', 'age', 'several_values'],
    ['Age: 16/17', 'age', 'several_values'],
    ['Age: 14→16', 'age', 'several_values'],
    ['Height: 150 cm (Part I), 166 cm (Part II)', 'height', 'several_values'],
    [
      'Height: 146 cm\nWeight: 1 kg\nHeight: 164 cm',
      'height',
      'several_values',
    ],
    ['Height:__ 165 cm (5\'5"); 167 cm (5\'6")', 'height', 'several_values'],
    ['Height:__ 155 - 158 cm', 'height', 'range'],
    ['Height:__ 147 cm-160 cm', 'height', 'range'],
    ['Age: ~20', 'age', 'approximate'],
    ['Age: Around 11', 'age', 'approximate'],
    ['Age: Late 20s', 'age', 'approximate'],
    ['Age: 20s', 'age', 'approximate'],
    ['Age (Est.): 15', 'age', 'approximate'],
    ['Height: a little over 100 cm', 'height', 'approximate'],
    ['Age: 12 (appearance)', 'age', 'qualified'],
    ['Age: Part II: 35', 'age', 'qualified'],
    ['Real Age: 500', 'age', 'qualified'],
    ['Breast Weight: 0.8 kg', 'weight', 'qualified'],
    ['Age: 12\nReal Age: 500', 'age', 'several_values'],
    ['Age: Unknown', 'age', 'unknown'],
    ['Age: ?', 'age', 'unknown'],
    ['Weight: Secret', 'weight', 'unknown'],
    ['Height: 152', 'height', 'no_unit'],
    ['Height: 160m', 'height', 'doubtful_unit'],
    ['__Height:__ 100 meters', 'height', 'doubtful_unit'],
    ['Height: 250 m', 'height', 'doubtful_unit'],
    ['Weight: No change', 'weight', 'unrecognised'],
    ['Blood Type: XF', 'blood_type', 'not_abo'],
    ['Age:__ ~!17!~', 'age', 'spoiler'],
    ['~!__Age:__ 28!~', 'age', 'spoiler'],
    ['__Age:__ 20\n~!__Age:__ 28!~', 'age', 'several_values'],
    [`${'He is a very tall man. '.repeat(8)}\nAge: 45`, 'age', 'after_prose'],
    ['Age:', 'age', 'empty'],
  ])('%s', (about, field, reason) => {
    expect(value(about, field)).toEqual(skip(reason))
  })

  test.each([
    'He says his age: 17 is a lie.',
    'She is 17 years old and 165 cm tall.',
    'Height/Weight: 147cm, 20kg',
  ])('never reads %s', (about) => {
    expect(parseAbout(about)).toEqual({})
  })

  test.each([
    ['Height: 1.61 cm', 'height'],
    ['Weight:__ 20 grs', 'weight'],
    ['Age: 5,000,000', 'age'],
  ])('implausible %s', (about, field) => {
    expect(value(about, field)).toEqual(skip('implausible'))
  })
})

describe('parseAbout birthdays', () => {
  test.each([
    ['Birthday: July 7', '--07-07'],
    ['Birthday: 10/21', '--10-21'],
    ['Birthday: 21/10', '--10-21'],
    ['Birthday: 5/5', '--05-05'],
    ['Birthday: February 29', '--02-29'],
    ['Birthday: March 14, Pisces', '--03-14'],
    ['Birthday: August 10 (Leo)', '--08-10'],
    ['Birthday: April 1, 1965', '1965-04-01'],
    ['Birthday: April 1965', '1965-04'],
    ['Date of Birth: 1455', '1455'],
    ['Birthday: 04/25/2498', '2498-04-25'],
  ])('%s', (about, expected) => {
    expect(value(about, 'birthday')).toEqual(ok(expected))
  })

  test.each([
    ['Birthday: 04/05', 'ambiguous_date'],
    ['Birthday: April', 'unrecognised'],
    ['Birthday: February 30', 'unrecognised'],
    ['Birthday: February 29, 1999', 'unrecognised'],
    ['Birthday: Spring 11', 'unrecognised'],
  ])('skips %s', (about, reason) => {
    expect(value(about, 'birthday')).toEqual(skip(reason))
  })
})

test('very long lines are parsed in linear time', () => {
  const run = (about: string) => {
    const started = performance.now()
    parseAbout(about)
    return performance.now() - started
  }
  const n = 200_000
  expect(run(`Age:${' '.repeat(n)}x`)).toBeLessThan(1_000)
  expect(run(`Age${' *_'.repeat(n)}`)).toBeLessThan(1_000)
  expect(run(`Height: ${'1 '.repeat(n)}`)).toBeLessThan(1_000)
  expect(run(`A: ${'age '.repeat(n)}`)).toBeLessThan(1_000)
  expect(run(`A: ${'Age: 1 '.repeat(20_000)}`)).toBeLessThan(2_000)
})
