import { BadRequestException } from '@nestjs/common';
import { pinChangeDetail, pinLabel, requestedPin } from './estate-location';

describe('requestedPin', () => {
  it('neither value sent means "keep the saved pin"', () => {
    expect(requestedPin({})).toBeUndefined();
  });

  it('both null clears the pin', () => {
    expect(requestedPin({ lat: null, lng: null })).toEqual({
      lat: null,
      lng: null,
    });
  });

  it('stores six decimals, as the numeric(9,6) columns do', () => {
    expect(requestedPin({ lat: 6.8763611, lng: 79.902 })).toEqual({
      lat: '6.876361',
      lng: '79.902000',
    });
  });

  it.each([
    [{ lat: 6.9 }, /Enter both latitude and longitude/],
    [{ lat: 6.9, lng: null }, /Enter both latitude and longitude/],
    [{ lat: null, lng: 80.7 }, /Enter both latitude and longitude/],
    [{ lat: 13.08, lng: 80.27 }, /outside Sri Lanka/],
    [{ lat: 79.902, lng: 6.876 }, /swapped/],
  ])('refuses %j with a 400', (input, message) => {
    expect(() => requestedPin(input)).toThrow(BadRequestException);
    expect(() => requestedPin(input)).toThrow(message);
  });
});

describe('pinLabel / pinChangeDetail', () => {
  const none = { lat: null, lng: null };
  const a = { lat: '6.876361', lng: '79.902000' };
  const b = { lat: '6.900000', lng: '80.100000' };

  it('labels a pin with six decimals, and no pin as null', () => {
    expect(pinLabel({ lat: '6.9', lng: '80.1' })).toBe('6.900000, 80.100000');
    expect(pinLabel(none)).toBeNull();
  });

  it('describes set, moved and cleared; nothing when unchanged', () => {
    expect(pinChangeDetail(none, a)).toBe(
      'Map location: — → 6.876361, 79.902000',
    );
    expect(pinChangeDetail(a, b)).toBe(
      'Map location: 6.876361, 79.902000 → 6.900000, 80.100000',
    );
    expect(pinChangeDetail(a, none)).toBe(
      'Map location: 6.876361, 79.902000 → cleared',
    );
    // the DB returns '6.876361' for a value saved as 6.8763610: still the same pin
    expect(pinChangeDetail(a, { lat: '6.8763610', lng: '79.902' })).toBeNull();
    expect(pinChangeDetail(none, none)).toBeNull();
  });
});
