import { describe, expect, it } from 'vitest'
import { estateOwnerSchema } from './schema'

const good = {
  ownerName: 'A. Perera',
  nic: '199012345678',
  contact: '0771234567',
  email: '',
  estateName: 'Hill Estate',
  address: 'Nuwara Eliya',
  location: 'Nuwara Eliya',
  pin: null,
  selfDelivery: false,
  paymentMethod: 'bank' as const,
  bank: 'Bank of Ceylon',
  branch: 'Kandy',
  account: '1234567890',
}
const accountMessages = (account: string) =>
  (estateOwnerSchema.safeParse({ ...good, account }).error?.issues ?? [])
    .filter((i) => i.path[0] === 'account')
    .map((i) => i.message)

describe('estate payment details (bug hunt #288, #26)', () => {
  it('an empty account number says it is required', () => {
    expect(accountMessages('')).toEqual(['Account number is required'])
    expect(accountMessages('   ')).toEqual(['Account number is required'])
  })
  it('letters in it say it must be numeric; digits pass', () => {
    expect(accountMessages('12AB')).toEqual(['Account number must be numeric'])
    expect(accountMessages('1234567890')).toEqual([])
  })
  it('a cash-paid owner needs no account', () => {
    expect(estateOwnerSchema.safeParse({ ...good, paymentMethod: 'cash', bank: '', branch: '', account: '' }).success).toBe(true)
  })
})
