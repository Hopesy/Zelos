import { Inject, Injectable, type OnApplicationBootstrap, type BeforeApplicationShutdown } from '@nestjs/common';
import { Config } from './config.js';
import { StorageMaintenance } from './storage-maintenance.mjs';

@Injectable()
export class StorageMaintenanceService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private maintenance: StorageMaintenance;
  constructor(@Inject(Config) config: Config) { this.maintenance = new StorageMaintenance(config.dataDir); }
  onApplicationBootstrap() { this.maintenance.start(); }
  async beforeApplicationShutdown() { await this.maintenance.close(); }
}
