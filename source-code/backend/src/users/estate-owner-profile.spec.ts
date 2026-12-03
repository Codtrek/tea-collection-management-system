import type { Repository } from 'typeorm';
import type { EstateOwnerEntity } from '../estates/estate-owner.entity';
import type { EstateEntity } from '../estates/estate.entity';
import type { User } from './user.entity';
import { UsersService } from './users.service';

/**
 * A newly verified estate owner has no estate yet: they add it in the app after signing in. The
 * sign-in profile used to require an estate, which would have locked every new owner out for good
 * once registration stopped handing out a token (Users-Roles-Addendum §12).
 */
describe('estate-owner sign-in profile', () => {
  const svc = (estate: { name: string } | null) =>
    new UsersService(
      {} as Repository<User>,
      {} as never,
      {
        findOne: jest.fn().mockResolvedValue({ id: 10, name: 'A. Owner' }),
      } as unknown as Repository<EstateOwnerEntity>,
      {
        findOne: jest.fn().mockResolvedValue(estate),
      } as unknown as Repository<EstateEntity>,
      {} as never,
    );

  it('an owner with no estate yet still has a profile (so they can sign in and add one)', async () => {
    await expect(svc(null).getEstateOwnerProfile(30)).resolves.toEqual({
      name: 'A. Owner',
      estate: undefined,
    });
  });

  it('with an estate, it is named', async () => {
    await expect(
      svc({ name: 'Hatale Estate' }).getEstateOwnerProfile(30),
    ).resolves.toEqual({ name: 'A. Owner', estate: 'Hatale Estate' });
  });
});
