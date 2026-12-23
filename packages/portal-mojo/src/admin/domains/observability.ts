import { namedPage } from './lazy-page';
import type { AdminSection } from '../core';
import { AWS_COSTS_PERMISSIONS, CLOUDWATCH_PERMISSIONS } from '../aws-permissions';
import { DASHBOARD_METRIC_PERMISSIONS } from '../dashboard/data';
import { EMAIL_ADMIN_PERMISSIONS } from '../messaging/models';
import { LOGS_ADMIN_PERMISSIONS, METRICS_EXPLORER_PERMISSIONS, METRICS_PERMISSIONS_ADMIN_PERMISSIONS } from '../monitoring/models';
import { JOBS_VIEW_PERMS } from '../jobs/models';
import { LOGIN_SUMMARY_PERMS } from '../security/devices/models';
import { SECURITY_VIEW_PERMS } from '../security-permissions';

export const ADMIN_DASHBOARD_PERMISSIONS = [...new Set([...DASHBOARD_METRIC_PERMISSIONS, ...SECURITY_VIEW_PERMS, ...JOBS_VIEW_PERMS, ...EMAIL_ADMIN_PERMISSIONS, ...LOGIN_SUMMARY_PERMS])];
export const DASHBOARD_ADMIN_SECTION: AdminSection = {
    id: 'dashboard', basePath: '', title: 'Dashboard', icon: 'bi-grid-1x2', navigationGroup: null, permissions: ADMIN_DASHBOARD_PERMISSIONS,
    routes: [{ path: '', label: 'Dashboard', loadComponent: () => import('../dashboard/AdminDashboardPage').then(namedPage('AdminDashboardPage')), permissions: ADMIN_DASHBOARD_PERMISSIONS, fallbackToFirstVisible: true }],
};
export const MONITORING_ADMIN_SECTION: AdminSection = {
    id: 'monitoring', basePath: '', title: 'Monitoring', icon: 'bi-activity', navigationGroup: 'observability',
    permissions: [...new Set([...LOGS_ADMIN_PERMISSIONS, ...METRICS_EXPLORER_PERMISSIONS, ...METRICS_PERMISSIONS_ADMIN_PERMISSIONS])],
    routes: [
        { path: 'logs', label: 'Logs', loadComponent: () => import('../monitoring/LogsPage').then(namedPage('LogsPage')), permissions: LOGS_ADMIN_PERMISSIONS },
        { path: 'metrics/explorer', label: 'Metrics Explorer', loadComponent: () => import('../monitoring/MetricsExplorerPage').then(namedPage('MetricsExplorerPage')), permissions: METRICS_EXPLORER_PERMISSIONS },
        { path: 'metrics/permissions', label: 'Metrics Permissions', loadComponent: () => import('../monitoring/MetricsPermissionsPage').then(namedPage('MetricsPermissionsPage')), permissions: METRICS_PERMISSIONS_ADMIN_PERMISSIONS },
    ],
};
export const CLOUDWATCH_ADMIN_SECTION: AdminSection = {
    id: 'cloudwatch', title: 'CloudWatch', icon: 'bi-clouds', navigationGroup: 'observability', permissions: CLOUDWATCH_PERMISSIONS,
    routes: [{ path: '', label: 'CloudWatch', loadComponent: () => import('../cloudwatch/CloudWatchDashboardPage').then(namedPage('CloudWatchDashboardPage')), permissions: CLOUDWATCH_PERMISSIONS }],
};
export const AWS_COSTS_ADMIN_SECTION: AdminSection = {
    id: 'aws-costs', title: 'AWS costs', icon: 'bi-currency-dollar', navigationGroup: 'observability', permissions: AWS_COSTS_PERMISSIONS,
    routes: [{ path: '', label: 'AWS costs', loadComponent: () => import('../aws-costs/AwsCostsPage').then(namedPage('AwsCostsPage')), permissions: AWS_COSTS_PERMISSIONS }],
};
export const OBSERVABILITY_ADMIN_SECTIONS = [DASHBOARD_ADMIN_SECTION, MONITORING_ADMIN_SECTION, CLOUDWATCH_ADMIN_SECTION, AWS_COSTS_ADMIN_SECTION] as const;
