import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';
import type Event from './Event';
import type ServiceOrder from './ServiceOrder';
import type User from './User';

/**
 * Documento (PDF, imagen o DWG) compartido con el equipo. Puede ser general, de un evento o de una
 * orden puntual (en ese caso también queda en su evento). Los confidenciales los ve solo quien tiene permiso.
 */
class Blueprint extends Model {
  declare id: number;
  declare companyId: number;
  declare eventId: number | null;
  declare serviceOrderId: number | null;
  /** Lo ven el administrador, quien lo subió y los roles con el permiso "Documentos confidenciales". */
  declare confidential: boolean;
  declare title: string;
  declare description: string | null;
  /** Clave del archivo en el almacenamiento privado (nunca una URL pública). */
  declare fileKey: string;
  declare fileName: string;
  declare mimeType: string;
  declare size: number;
  declare uploadedBy: number | null;
  declare createdAt: Date;
  declare Event?: Event;
  declare ServiceOrder?: ServiceOrder;
  declare Uploader?: User;
}

Blueprint.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    companyId: { type: DataTypes.INTEGER, allowNull: false },
    eventId: { type: DataTypes.INTEGER, allowNull: true },
    serviceOrderId: { type: DataTypes.INTEGER, allowNull: true },
    confidential: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    title: { type: DataTypes.STRING(160), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    fileKey: { type: DataTypes.STRING(300), allowNull: false },
    fileName: { type: DataTypes.STRING(200), allowNull: false },
    mimeType: { type: DataTypes.STRING(80), allowNull: false },
    size: { type: DataTypes.INTEGER, allowNull: false },
    uploadedBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  { sequelize, modelName: 'Blueprint', tableName: 'Blueprint', timestamps: true },
);

export default Blueprint;
