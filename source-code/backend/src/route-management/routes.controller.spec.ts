import type { ModuleKey } from '../admin/admin-map';
import {
  PERMISSION_META,
  permissionRefusal,
  type PermissionRequirement,
} from '../auth/permissions';
import { RoutesController } from './routes.controller';

type Level = 'none' | 'view' | 'edit' | 'approve';

const need = (handler: keyof RoutesController): PermissionRequirement =>
  Reflect.getMetadata(
    PERMISSION_META,
    // eslint-disable-next-line @typescript-eslint/unbound-method -- read as a metadata key, never called
    RoutesController.prototype[handler] as object,
  ) as PermissionRequirement;

const can = (
  handler: keyof RoutesController,
  levels: Partial<Record<ModuleKey, Level>>,
) => permissionRefusal(need(handler), levels) === null;

/** The Routes editor works on the `routes` key alone: Agent Dispatch access is not needed. */
describe('RoutesController permissions', () => {
  const routesEditorOnly = { routes: 'edit', dispatch: 'none' } as const;

  it('a role with routes: edit and no dispatch access can pick an agent and preview a move', () => {
    expect(can('agents', routesEditorOnly)).toBe(true);
    expect(can('movePreview', routesEditorOnly)).toBe(true);
    expect(can('assignAgent', routesEditorOnly)).toBe(true);
    expect(can('setStops', routesEditorOnly)).toBe(true);
  });

  it('both new reads need routes: view', () => {
    const dispatchOnly = { routes: 'none', dispatch: 'approve' } as const;
    expect(can('agents', dispatchOnly)).toBe(false);
    expect(can('movePreview', dispatchOnly)).toBe(false);
    expect(can('agents', { routes: 'view' })).toBe(true);
    expect(can('movePreview', { routes: 'view' })).toBe(true);
  });

  it('the code suggestion is for route editors only', () => {
    expect(can('nextCode', { routes: 'edit', dispatch: 'none' })).toBe(true);
    expect(can('nextCode', { routes: 'view' })).toBe(false);
  });
});
