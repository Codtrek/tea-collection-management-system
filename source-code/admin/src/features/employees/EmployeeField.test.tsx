import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Field, OptionalDate } from './EmployeeField'

/*
  EMP-03 Overview: the seeded agents have no date of birth or address. The API sends '' for
  them, which used to print "NaN undefined NaN" and an empty address.
*/
const html = (node: React.ReactElement) => renderToStaticMarkup(node)

describe('employee detail fields', () => {
  it('a missing date of birth shows "Not recorded", never NaN', () => {
    for (const dob of ['', null, undefined, 'garbage']) {
      const out = html(<Field label="Date of birth" value={<OptionalDate value={dob} />} />)
      expect(out).toContain('Not recorded')
      expect(out).not.toContain('NaN')
      expect(out).not.toContain('undefined')
    }
  })

  it('an empty address shows "Not recorded" in muted text', () => {
    const out = html(<Field label="Address" value="" />)
    expect(out).toContain('<span class="text-text-muted">Not recorded</span>')
  })

  it('a whitespace-only value counts as missing', () => {
    expect(html(<Field label="Contact" value="   " />)).toContain('Not recorded')
  })

  it('real values are shown as they are', () => {
    expect(html(<Field label="Date of birth" value={<OptionalDate value="1990-03-07" />} />)).toContain('07 Mar 1990')
    const address = html(<Field label="Address" value="12 Temple Rd, Kandy" />)
    expect(address).toContain('12 Temple Rd, Kandy')
    expect(address).not.toContain('Not recorded')
  })
})
