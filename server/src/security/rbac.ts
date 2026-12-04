export const ROLES = [
  'ORG_ADMIN',
  'PHARMACY_OWNER',
  'STORE_MANAGER',
  'REGISTERED_PHARMACIST',
  'CASHIER',
  'INVENTORY_MANAGER',
  'PROCUREMENT_MANAGER',
  'HOSPITAL_PHARMACIST',
  'DOCTOR',
  'NURSE',
  'INSURANCE_EXEC',
  'AUDITOR',
  'DELIVERY_PERSONNEL',
  'PATIENT',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'dashboard:view',
  'pos:bill',
  'pos:discount_override',
  'pos:return',
  'catalog:read',
  'catalog:write',
  'inventory:read',
  'inventory:adjust',
  'inventory:transfer',
  'inventory:recall',
  'purchases:read',
  'purchases:inward',
  'purchases:create_po',
  'purchases:approve_po',
  'rx:read',
  'rx:upload',
  'rx:verify',
  'rx:dispense_controlled',
  'clinical:screen',
  'clinical:override_ddi',
  'patients:read',
  'patients:write',
  'hospital:read',
  'hospital:order',
  'hospital:dispense',
  'hospital:emar',
  'hospital:narcotic',
  'insurance:read',
  'insurance:manage',
  'compliance:read',
  'compliance:export',
  'compliance:amend',
  'reports:financial',
  'reports:operational',
  'agents:read',
  'agents:run',
  'agents:approve',
  'sync:use',
  'delivery:read',
  'delivery:update',
  'patient:portal',
  'admin:users',
  'admin:stores',
  'admin:integrations',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL_PERMS: Permission[] = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ORG_ADMIN: ALL_PERMS,
  PHARMACY_OWNER: ALL_PERMS.filter((p) => p !== 'hospital:emar' && p !== 'hospital:order'),
  STORE_MANAGER: [
    'dashboard:view',
    'pos:bill',
    'pos:discount_override',
    'pos:return',
    'catalog:read',
    'catalog:write',
    'inventory:read',
    'inventory:adjust',
    'inventory:transfer',
    'inventory:recall',
    'purchases:read',
    'purchases:inward',
    'purchases:create_po',
    'purchases:approve_po',
    'rx:read',
    'rx:upload',
    'clinical:screen',
    'patients:read',
    'patients:write',
    'compliance:read',
    'compliance:export',
    'reports:financial',
    'reports:operational',
    'agents:read',
    'agents:run',
    'agents:approve',
    'sync:use',
    'admin:users',
    'admin:stores',
  ],
  REGISTERED_PHARMACIST: [
    'dashboard:view',
    'pos:bill',
    'pos:return',
    'catalog:read',
    'inventory:read',
    'inventory:recall',
    'purchases:read',
    'purchases:inward',
    'rx:read',
    'rx:upload',
    'rx:verify',
    'rx:dispense_controlled',
    'clinical:screen',
    'clinical:override_ddi',
    'patients:read',
    'patients:write',
    'compliance:read',
    'compliance:export',
    'compliance:amend',
    'reports:operational',
    'agents:read',
    'agents:run',
    'sync:use',
  ],
  CASHIER: [
    'dashboard:view',
    'pos:bill',
    'catalog:read',
    'inventory:read',
    'rx:upload',
    'clinical:screen',
    'patients:read',
    'sync:use',
  ],
  INVENTORY_MANAGER: [
    'dashboard:view',
    'catalog:read',
    'catalog:write',
    'inventory:read',
    'inventory:adjust',
    'inventory:transfer',
    'inventory:recall',
    'purchases:read',
    'purchases:inward',
    'purchases:create_po',
    'reports:operational',
    'agents:read',
    'agents:run',
    'sync:use',
  ],
  PROCUREMENT_MANAGER: [
    'dashboard:view',
    'catalog:read',
    'inventory:read',
    'purchases:read',
    'purchases:inward',
    'purchases:create_po',
    'purchases:approve_po',
    'reports:operational',
    'agents:read',
    'agents:run',
    'agents:approve',
  ],
  HOSPITAL_PHARMACIST: [
    'dashboard:view',
    'catalog:read',
    'inventory:read',
    'inventory:adjust',
    'inventory:recall',
    'rx:read',
    'rx:verify',
    'rx:dispense_controlled',
    'clinical:screen',
    'clinical:override_ddi',
    'patients:read',
    'hospital:read',
    'hospital:dispense',
    'hospital:narcotic',
    'compliance:read',
    'reports:operational',
    'agents:read',
    'sync:use',
  ],
  DOCTOR: [
    'dashboard:view',
    'catalog:read',
    'rx:read',
    'clinical:screen',
    'patients:read',
    'hospital:read',
    'hospital:order',
  ],
  NURSE: [
    'dashboard:view',
    'catalog:read',
    'patients:read',
    'hospital:read',
    'hospital:emar',
    'hospital:narcotic',
  ],
  INSURANCE_EXEC: [
    'dashboard:view',
    'patients:read',
    'hospital:read',
    'insurance:read',
    'insurance:manage',
    'reports:financial',
  ],
  AUDITOR: [
    'dashboard:view',
    'catalog:read',
    'inventory:read',
    'purchases:read',
    'rx:read',
    'compliance:read',
    'compliance:export',
    'insurance:read',
    'reports:financial',
    'reports:operational',
  ],
  DELIVERY_PERSONNEL: ['dashboard:view', 'delivery:read', 'delivery:update'],
  PATIENT: ['patient:portal'],
};

export const ROLE_MAX_DISCOUNT_BPS: Record<Role, number> = {
  ORG_ADMIN: 5000, // 50%
  PHARMACY_OWNER: 5000,
  STORE_MANAGER: 2500, // 25%
  REGISTERED_PHARMACIST: 1500, // 15%
  CASHIER: 500, // 5%
  INVENTORY_MANAGER: 0,
  PROCUREMENT_MANAGER: 0,
  HOSPITAL_PHARMACIST: 1000,
  DOCTOR: 0,
  NURSE: 0,
  INSURANCE_EXEC: 1000,
  AUDITOR: 0,
  DELIVERY_PERSONNEL: 0,
  PATIENT: 0,
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function getRoleDefaultRoute(role: Role): string {
  switch (role) {
    case 'CASHIER':
      return '/pos';
    case 'HOSPITAL_PHARMACIST':
    case 'DOCTOR':
    case 'NURSE':
      return '/hospital';
    case 'INSURANCE_EXEC':
      return '/insurance';
    case 'DELIVERY_PERSONNEL':
      return '/deliveries';
    case 'PATIENT':
      return '/patient-portal';
    default:
      return '/overview';
  }
}
