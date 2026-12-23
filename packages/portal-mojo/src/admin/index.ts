// Compatibility aggregate: every historical named export remains available
// here. Importing it intentionally installs the legacy DNS and Rule field
// registrations; use admin/core or a domain subpath for a narrow entry.
export * from './core';
export * from './credentials';
export * from './monitoring';
export * from './cloudwatch';
export * from './aws-costs';
export * from './settings';
export * from './bouncer';
export * from './security-permissions';
export * from './security';
export * from './incidents';
export * from './rules';
export * from './identity';
export * from './signin';
export * from './jobs';
export * from './network';
export * from './dns';
export * from './storage';
export * from './edge';
export * from './shortlinks';
export * from './messaging';
export * from './phonehub';
export * from './dashboard';
export * from './assistant';
export { ADMIN_SECTIONS } from './registry';
export { FleetConfigurationPage, FleetNodeStatus } from './fleet-configuration/FleetConfigurationPage';
export { FLEET_CONFIGURATION_ADMIN_SECTION } from './domains/operations';
export * from './fleet';
export * from './geolocation';
export { FLEET_ADMIN_SECTION } from './domains/infrastructure';
export { GEOLOCATION_ADMIN_SECTION } from './domains/operations';
export * from './maintenance';
export { MAINTENANCE_ADMIN_SECTION } from './domains/operations';
export * from './deployments';
export { DEPLOYMENTS_ADMIN_SECTION } from './domains/operations';
