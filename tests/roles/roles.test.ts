import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeGymRole,
  isGymAdmin,
  canManageConfiguration,
  canManageStaff,
  canManagePlans,
  canManageBranches,
  canAccessBotModule,
  canAccessAuditLog,
  canAccessBranch,
  filterBranchesForRole,
  resolveBranchForRole,
  isAdminOnlyPath,
  canAccessPathByRole,
} from '../../lib/permissions'
import { sanitizeAuditMetadata } from '../../lib/audit-sanitize'
import { signTenantToken, verifyTenantToken } from '../../lib/auth'
import { hashPasswordSha256 } from '../../lib/password'
import {
  generatePassword,
  generateUsername,
  isValidUsername,
  normalizeUsernameInput,
} from '../../lib/user-credentials'
import { groupStaffOptions } from '../../lib/staff-grouping'
import { isCouplePlanName, splitCoupleCashback } from '../../lib/couple-plan'
import { isValidCedula, normalizeCedula } from '../../lib/cedula'
import {
  ALL_PANEL_MODULES,
  canAccessClubPathByModules,
  firstAllowedClubPath,
  hasPanelModule,
  normalizePanelModules,
  parsePanelModules,
  serializePanelModules,
} from '../../lib/panel-modules'

const branches = [
  { id: 'b-centro', name: 'Centro' },
  { id: 'b-sur', name: 'Sur' },
  { id: 'b-utpl', name: 'UTPL' },
]

test('roles del gimnasio: solo OWNER/ADMIN y MANAGER tienen acceso; el resto se deniega por defecto', () => {
  assert.equal(normalizeGymRole('OWNER'), 'OWNER')
  assert.equal(normalizeGymRole('ADMIN'), 'OWNER')
  assert.equal(normalizeGymRole('MANAGER'), 'MANAGER')
  assert.equal(normalizeGymRole('TRAINER'), null)
  assert.equal(normalizeGymRole('RECEPTION'), null)
  assert.equal(normalizeGymRole(undefined), null)
  assert.equal(normalizeGymRole(null), null)

  assert.equal(isGymAdmin('OWNER'), true)
  assert.equal(isGymAdmin('ADMIN'), true)
  assert.equal(isGymAdmin('MANAGER'), false)
  assert.equal(isGymAdmin('TRAINER'), false)
})

test('permisos administrativos: solo Admin del gimnasio gestiona configuracion, planes, sedes, personal, bot y auditoria', () => {
  for (const fn of [
    canManageConfiguration,
    canManageStaff,
    canManagePlans,
    canManageBranches,
    canAccessBotModule,
    canAccessAuditLog,
  ]) {
    assert.equal(fn('OWNER'), true)
    assert.equal(fn('ADMIN'), true)
    assert.equal(fn('MANAGER'), false)
    assert.equal(fn('TRAINER'), false)
    assert.equal(fn(undefined), false)
  }
})

test('acceso por sede: Admin accede a todas; Manager solo a sus sedes asignadas; desconocido denegado', () => {
  assert.equal(canAccessBranch('OWNER', [], 'b-centro'), true)
  assert.equal(canAccessBranch('OWNER', [], 'b-utpl'), true)
  assert.equal(canAccessBranch('MANAGER', ['b-centro', 'b-sur'], 'b-centro'), true)
  assert.equal(canAccessBranch('MANAGER', ['b-centro', 'b-sur'], 'b-utpl'), false)
  assert.equal(canAccessBranch('MANAGER', [], 'b-centro'), false)
  assert.equal(canAccessBranch('MANAGER', ['b-centro'], null), false)
  assert.equal(canAccessBranch('TRAINER', ['b-centro'], 'b-centro'), false)
})

test('filtro y resolucion de sedes por rol', () => {
  assert.deepEqual(
    filterBranchesForRole(branches, 'OWNER', []).map((b) => b.id),
    ['b-centro', 'b-sur', 'b-utpl']
  )
  assert.deepEqual(
    filterBranchesForRole(branches, 'MANAGER', ['b-sur', 'b-utpl']).map((b) => b.id),
    ['b-sur', 'b-utpl']
  )
  assert.deepEqual(filterBranchesForRole(branches, 'TRAINER', ['b-sur']), [])

  assert.equal(resolveBranchForRole('OWNER', 'b-utpl', [], 'b-centro'), 'b-utpl')
  assert.equal(resolveBranchForRole('OWNER', undefined, [], 'b-centro'), 'b-centro')
  assert.equal(resolveBranchForRole('MANAGER', 'b-sur', ['b-centro', 'b-sur'], 'b-centro'), 'b-sur')
  assert.equal(resolveBranchForRole('MANAGER', 'b-utpl', ['b-centro', 'b-sur'], 'b-centro'), 'b-centro')
  assert.equal(resolveBranchForRole('MANAGER', undefined, ['b-sur'], 'b-centro'), 'b-sur')
  assert.equal(resolveBranchForRole('TRAINER', 'b-sur', ['b-sur'], 'b-sur'), undefined)
})

test('rutas administrativas: Manager no accede a configuracion, usuarios, auditoria ni bot', () => {
  for (const path of [
    '/club/configuracion',
    '/club/configuracion-bot',
    '/club/promociones',
    '/club/notificaciones',
    '/club/usuarios',
    '/club/auditoria',
    '/bot-dashboard',
    '/configuracion',
    '/logs',
    '/clientes/123',
  ]) {
    assert.equal(isAdminOnlyPath(path), true)
    assert.equal(canAccessPathByRole('MANAGER', path), false)
    assert.equal(canAccessPathByRole('OWNER', path), true)
    assert.equal(canAccessPathByRole('ADMIN', path), true)
  }

  for (const path of ['/club/dashboard', '/club/evaluaciones', '/club/billetera']) {
    assert.equal(isAdminOnlyPath(path), false)
    assert.equal(canAccessPathByRole('MANAGER', path), true)
  }
})

test('auditoria: redacta claves sensibles, conserva datos seguros y acota tamano/profundidad', () => {
  const longText = 'x'.repeat(500)
  const sanitized = sanitizeAuditMetadata({
    action: 'STAFF_CREATE',
    amount: 25,
    nested: {
      password: 'secreto',
      apiKey: 'sk-123',
      token: 'abc',
      safe: 'ok',
      deep: { a: { b: { c: 'muy profundo' } } },
    },
    items: [{ name: 'A', secret: 'no' }],
    authorization: 'Bearer x',
    cookie: 'gym_session=x',
    cardNumber: '4111',
    notes: longText,
  })

  assert.ok(sanitized)
  assert.equal(sanitized!.action, 'STAFF_CREATE')
  assert.equal(sanitized!.amount, 25)
  const nested = sanitized!.nested as any
  assert.equal(nested.password, '[REDACTED]')
  assert.equal(nested.apiKey, '[REDACTED]')
  assert.equal(nested.token, '[REDACTED]')
  assert.equal(nested.safe, 'ok')
  assert.equal(sanitized!.authorization, '[REDACTED]')
  assert.equal(sanitized!.cookie, '[REDACTED]')
  assert.equal(sanitized!.cardNumber, '[REDACTED]')
  assert.ok(String(sanitized!.notes).length <= 203)
  assert.equal((sanitized!.items as any[])[0].secret, '[REDACTED]')
  assert.equal(sanitizeAuditMetadata(null), null)
  assert.equal(sanitizeAuditMetadata(['no-es-objeto']), null)
})

test('token de tenant conserva staffId y rol para revalidacion server-side', async () => {
  const token = await signTenantToken('t-1', 'fitzone-demo', 'MANAGER', 'b-sur', 'staff-123')
  const payload = await verifyTenantToken(token)
  assert.equal(payload.tenantId, 't-1')
  assert.equal(payload.tenantSlug, 'fitzone-demo')
  assert.equal(payload.role, 'MANAGER')
  assert.equal(payload.branchId, 'b-sur')
  assert.equal(payload.staffId, 'staff-123')

  const ownerToken = await signTenantToken('t-1', 'titanus-gym', 'OWNER', 'b-centro')
  const ownerPayload = await verifyTenantToken(ownerToken)
  assert.equal(ownerPayload.role, 'OWNER')
  assert.equal(ownerPayload.staffId, undefined)
})

test('hash de contrasena es SHA-256 estable', () => {
  assert.equal(hashPasswordSha256('prueba123').length, 64)
  assert.equal(hashPasswordSha256('prueba123'), hashPasswordSha256('prueba123'))
  assert.notEqual(hashPasswordSha256('prueba123'), hashPasswordSha256('prueba124'))
})

test('usuario normal: validacion, normalizacion y generacion automatica', () => {
  assert.equal(normalizeUsernameInput('  Ana.Torres  '), 'ana.torres')
  assert.equal(isValidUsername('ana.torres482'), true)
  assert.equal(isValidUsername('ab'), false)
  assert.equal(isValidUsername('ana torres'), false)
  assert.equal(isValidUsername('ana@correo.com'), false)

  const generated = generateUsername('Sofía Caicedo')
  assert.equal(isValidUsername(generated), true)
  assert.ok(generated.startsWith('scaicedo'))
  assert.ok(generated.length <= 12)
  const generatedFour = generateUsername('David Alfonso Montaleza Quizphe')
  assert.ok(generatedFour.startsWith('dmontaleza'))
  assert.ok(generatedFour.length <= 12)
  assert.notEqual(generateUsername('Ana Torres'), generateUsername('Ana Torres'))
})

test('contrasena automatica: 8 caracteres con mayuscula, minuscula y digito', () => {
  const pwd = generatePassword()
  assert.equal(pwd.length, 8)
  assert.match(pwd, /[A-Z]/)
  assert.match(pwd, /[a-z]/)
  assert.match(pwd, /[0-9]/)
  assert.notEqual(generatePassword(), generatePassword())
  assert.equal(generatePassword(4).length, 8)
  assert.equal(generatePassword(12).length, 12)
})

test('personal repetido por sede se agrupa como una persona con varias sedes', () => {
  const grouped = groupStaffOptions([
    { id: 's-1', name: 'Carlos Rivas', role: 'ENTRENADOR', username: null, branchId: 'b-utpl', branchName: 'UTPL' },
    { id: 's-2', name: 'Carlos Rivas', role: 'ENTRENADOR', username: null, branchId: 'b-centro', branchName: 'Centro' },
    { id: 's-3', name: 'Sofía Caicedo', role: 'ENTRENADOR', username: 'sofia.caicedo123', branchId: 'b-sur', branchName: 'Sur' },
    { id: 's-4', name: '  carlos   rivas ', role: 'ENTRENADOR', username: null, branchId: 'b-sur', branchName: 'Sur' },
  ])

  assert.equal(grouped.length, 2)
  const carlos = grouped.find((g) => g.key === 'carlos rivas')
  assert.ok(carlos)
  assert.deepEqual(carlos!.staffIds, ['s-1', 's-2', 's-4'])
  assert.deepEqual(carlos!.branches, ['UTPL', 'Centro', 'Sur'])
  assert.deepEqual(carlos!.branchIds, ['b-utpl', 'b-centro', 'b-sur'])
  assert.equal(carlos!.hasUser, false)

  const sofia = grouped.find((g) => g.key === 'sofia caicedo')
  assert.ok(sofia)
  assert.equal(sofia!.hasUser, true)
})

test('modulos por usuario: parseo, validacion, permisos, rutas y primer modulo permitido', () => {
  assert.deepEqual(parsePanelModules(null), ALL_PANEL_MODULES)
  assert.deepEqual(parsePanelModules('dashboard,billetera'), ['dashboard', 'billetera'])
  assert.deepEqual(parsePanelModules('invalido'), ALL_PANEL_MODULES)

  assert.deepEqual(normalizePanelModules(['dashboard', 'evaluaciones']), ['dashboard', 'evaluaciones'])
  assert.equal(normalizePanelModules([]), null)
  assert.equal(normalizePanelModules(['dashboard', 'otro']), null)
  assert.equal(normalizePanelModules('dashboard'), null)

  assert.equal(serializePanelModules(['billetera', 'billetera', 'dashboard']), 'billetera,dashboard')

  assert.equal(hasPanelModule('OWNER', [], 'billetera'), true)
  assert.equal(hasPanelModule('MANAGER', ['dashboard'], 'dashboard'), true)
  assert.equal(hasPanelModule('MANAGER', ['dashboard'], 'billetera'), false)
  assert.equal(hasPanelModule('MANAGER', undefined, 'evaluaciones'), true)
  assert.equal(hasPanelModule('TRAINER', ['dashboard'], 'dashboard'), false)

  assert.equal(canAccessClubPathByModules('MANAGER', ['dashboard', 'billetera'], '/club/billetera'), true)
  assert.equal(canAccessClubPathByModules('MANAGER', ['dashboard', 'billetera'], '/club/evaluaciones'), false)
  assert.equal(canAccessClubPathByModules('OWNER', [], '/club/evaluaciones'), true)
  assert.equal(firstAllowedClubPath('MANAGER', ['evaluaciones', 'billetera']), '/club/evaluaciones')
  assert.equal(firstAllowedClubPath('MANAGER', ['billetera']), '/club/billetera')
  assert.equal(firstAllowedClubPath('OWNER', ['billetera']), '/club/dashboard')
})

test('cedula: normalizacion y validacion basica de 10 digitos', () => {
  assert.equal(normalizeCedula('171234567-8'), '1712345678')
  assert.equal(normalizeCedula('  17 123 456 78 '), '1712345678')
  assert.equal(isValidCedula('1712345678'), true)
  assert.equal(isValidCedula('171234567-8'), true)
  assert.equal(isValidCedula('12345'), false)
  assert.equal(isValidCedula('17123456789'), false)
  assert.equal(isValidCedula('abcdefghij'), false)
})

test('deteccion de plan pareja por nombre oficial', () => {
  assert.equal(isCouplePlanName('Plan de pareja'), true)
  assert.equal(isCouplePlanName('PLAN PAREJA'), true)
  assert.equal(isCouplePlanName('Plan de Parejas'), true)
  assert.equal(isCouplePlanName('Mensualidad Estándar'), false)
  assert.equal(isCouplePlanName('Plan Amigos 2 personas'), true)
  assert.equal(isCouplePlanName('Plan Amigos dos personas'), true)
  assert.equal(isCouplePlanName('Plan Amigos mensual'), false)
  assert.equal(isCouplePlanName(null), false)
})

test('plan pareja: cashback se divide 50/50 sin perder centavos', () => {
  assert.deepEqual(splitCoupleCashback(10), { payer: 5, partner: 5 })
  assert.deepEqual(splitCoupleCashback(5.5), { payer: 2.75, partner: 2.75 })
  assert.deepEqual(splitCoupleCashback(0.05), { payer: 0.03, partner: 0.02 })
  assert.deepEqual(splitCoupleCashback(0), { payer: 0, partner: 0 })
  const split = splitCoupleCashback(7.77)
  assert.equal(parseFloat((split.payer + split.partner).toFixed(2)), 7.77)
})

test('personal con apellido extra en otra sede se agrupa como la misma persona', () => {
  const grouped = groupStaffOptions([
    { id: 'd-1', name: 'David Alfonso Montaleza', role: 'ENTRENADOR', username: null, branchId: 'b-sur', branchName: 'Sur' },
    { id: 'd-2', name: 'David Alfonso Montaleza Quizphe', role: 'ENTRENADOR', username: null, branchId: 'b-utpl', branchName: 'UTPL' },
    { id: 'd-3', name: 'David Alejandro Ludeña Cordova', role: 'ENTRENADOR', username: null, branchId: 'b-centro', branchName: 'Centro' },
    { id: 'd-4', name: 'David Alejandro Ludeña Cordova', role: 'ENTRENADOR', username: null, branchId: 'b-sur', branchName: 'Sur' },
  ])

  assert.equal(grouped.length, 2)
  const davidAlfonso = grouped.find((g) => g.branches.includes('UTPL'))
  assert.ok(davidAlfonso)
  assert.deepEqual(davidAlfonso!.staffIds, ['d-1', 'd-2'])
  assert.deepEqual(davidAlfonso!.branches, ['Sur', 'UTPL'])
  assert.equal(davidAlfonso!.name, 'David Alfonso Montaleza Quizphe')

  const davidAlejandro = grouped.find((g) => g.branches.includes('Centro'))
  assert.ok(davidAlejandro)
  assert.deepEqual(davidAlejandro!.branches, ['Centro', 'Sur'])
  assert.equal(grouped.some((g) => g.name.includes('Alfonso') && g.name.includes('Alejandro')), false)
})
