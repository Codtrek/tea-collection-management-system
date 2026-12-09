import type { Request } from 'express';
import type { AuthService } from '../../auth/auth.service';
import type { CollectionRequestService } from './collection-request.service';
import { CollectionRequestController } from './collection-request.controller';
import { CollectionRequestDto } from './dto/create-collection-request.dto';

describe('CollectionRequestController session authentication', () => {
  it('uses the shared estate-session check before handling an Estate Manager request', async () => {
    const requireEstateSession = jest.fn().mockResolvedValue({
      userId: 21,
      role: 'Estate Manager',
    });
    const create = jest.fn().mockResolvedValue({ id: 8 });
    const controller = new CollectionRequestController(
      { create } as unknown as CollectionRequestService,
      { requireEstateSession } as unknown as AuthService,
    );
    const dto = Object.assign(new CollectionRequestDto(), {
      estateId: 7,
      notes: 'Tomorrow morning',
    });
    const request = {
      headers: { authorization: 'Bearer manager-token' },
    } as Request;

    await expect(controller.create(dto, request)).resolves.toEqual({ id: 8 });

    expect(requireEstateSession.mock.calls[0] as unknown).toEqual([
      'manager-token',
    ]);
    expect(create.mock.calls[0] as unknown).toEqual([
      dto,
      21,
      'Estate Manager',
    ]);
  });
});
