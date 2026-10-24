import { Request, Response } from 'express';
import { Op, WhereOptions } from 'sequelize';
import { canSeeConfidentialDocs, tenant } from '../middlewares/auth';
import { Blueprint, Event, ServiceOrder, User } from '../models';
import { deletePrivateFile, savePrivateFile, sendPrivateFile } from '../services/storage';
import { HttpError, parseId } from '../utils/http';

/**
 * Documentos de la empresa (antes "planos"): generales, de un evento o de una orden puntual.
 * Los confidenciales los ven solo el administrador, quien los subió y los roles con ese permiso.
 */

const visibleTo = (req: Request): WhereOptions =>
  canSeeConfidentialDocs(req.user) ? {} : { [Op.or]: [{ confidential: false }, { uploadedBy: req.user!.id }] };

const isTrue = (value: unknown) => value === true || value === 'true' || value === '1';

/** Evento y orden del documento. Si es de una orden, el evento es el de la orden. */
const parseLinks = async (body: Record<string, unknown>, companyId: number) => {
  if (body.serviceOrderId) {
    const order = await ServiceOrder.findOne({ where: { id: parseId(body.serviceOrderId, 'orden'), companyId }, attributes: ['id', 'eventId'] });
    if (!order) throw new HttpError(404, 'La orden no existe.');
    return { eventId: order.eventId, serviceOrderId: order.id };
  }
  if (body.eventId) {
    const event = await Event.findOne({ where: { id: parseId(body.eventId, 'evento'), companyId }, attributes: ['id'] });
    if (!event) throw new HttpError(404, 'El evento no existe.');
    return { eventId: event.id, serviceOrderId: null };
  }
  return { eventId: null, serviceOrderId: null };
};

const parseTitle = (value: unknown) => {
  const title = String(value ?? '').trim();
  if (title.length > 160) throw new HttpError(400, 'El título es demasiado largo.', { title: 'Máximo 160 caracteres.' });
  return title;
};

/**
 * `?event=` todos los del evento (también los de sus órdenes).
 * `?order=` los del evento en general más los de esa orden (no los de otras órdenes del mismo evento).
 */
export const listBlueprints = async (req: Request, res: Response) => {
  const companyId = tenant(req);
  const and: WhereOptions[] = [{ companyId }, visibleTo(req)];
  const orderId = Number(req.query.order) || null;
  const eventId = Number(req.query.event) || null;
  if (orderId) {
    const order = await ServiceOrder.findOne({ where: { id: orderId, companyId }, attributes: ['id', 'eventId'] });
    if (!order) throw new HttpError(404, 'La orden no existe.');
    and.push({ [Op.or]: [{ serviceOrderId: order.id }, { eventId: order.eventId, serviceOrderId: null }] });
  } else if (eventId) {
    and.push({ eventId });
  }
  res.json(
    await Blueprint.findAll({
      where: { [Op.and]: and },
      attributes: { exclude: ['fileKey'] },
      include: [
        { model: Event, attributes: ['id', 'eventName', 'dateEvent'] },
        { model: ServiceOrder, attributes: ['id'] },
        { model: User, as: 'Uploader', attributes: ['id', 'username', 'firstname', 'lastname'] },
      ],
      order: [['createdAt', 'DESC']],
    }),
  );
};

export const uploadBlueprint = async (req: Request, res: Response) => {
  if (!req.file) throw new HttpError(400, 'Elegí el archivo.');
  const companyId = tenant(req);
  const title = parseTitle(req.body.title) || req.file.originalname.replace(/\.[^.]+$/, '').slice(0, 160);
  const links = await parseLinks(req.body, companyId);
  const confidential = isTrue(req.body.confidential);

  const { key, mime } = await savePrivateFile(req.file.buffer, `empresas/${companyId}/planos`, 'plano');
  const blueprint = await Blueprint.create({
    companyId,
    ...links,
    confidential,
    title,
    description: String(req.body.description || '').trim() || null,
    fileKey: key,
    fileName: req.file.originalname.slice(0, 200),
    mimeType: mime,
    size: req.file.size,
    uploadedBy: req.user!.id,
  });
  res.status(201).json({ message: confidential ? 'Documento confidencial subido.' : 'Documento subido: ya lo ve todo el equipo.', id: blueprint.id });
};

/** Solo se encuentra si quien lo pide lo puede ver (un confidencial ajeno da 404, como si no existiera). */
const findBlueprint = async (req: Request) => {
  const blueprint = await Blueprint.findOne({ where: { [Op.and]: [{ id: parseId(req.params.id), companyId: tenant(req) }, visibleTo(req)] } });
  if (!blueprint) throw new HttpError(404, 'Documento no encontrado.');
  return blueprint;
};

/** Cambiar título, notas, evento u orden, y si es confidencial. */
export const updateBlueprint = async (req: Request, res: Response) => {
  const blueprint = await findBlueprint(req);
  const updates: Record<string, unknown> = {};
  if (req.body.title !== undefined) {
    const title = parseTitle(req.body.title);
    if (!title) throw new HttpError(400, 'El título es obligatorio.', { title: 'Obligatorio.' });
    updates.title = title;
  }
  if (req.body.description !== undefined) updates.description = String(req.body.description ?? '').trim() || null;
  if (req.body.eventId !== undefined || req.body.serviceOrderId !== undefined) Object.assign(updates, await parseLinks(req.body, tenant(req)));
  if (req.body.confidential !== undefined) updates.confidential = isTrue(req.body.confidential);
  await blueprint.update(updates);
  res.json({ message: 'Documento actualizado.' });
};

/** Descarga (o vista en el navegador, para PDF e imágenes). */
export const downloadBlueprint = async (req: Request, res: Response) => {
  const blueprint = await findBlueprint(req);
  await sendPrivateFile(res, blueprint.fileKey, {
    contentType: blueprint.mimeType,
    fileName: blueprint.fileName,
    inline: req.query.view === '1' && blueprint.mimeType !== 'image/vnd.dwg',
  });
};

export const deleteBlueprint = async (req: Request, res: Response) => {
  const blueprint = await findBlueprint(req);
  await blueprint.destroy();
  await deletePrivateFile(blueprint.fileKey);
  res.json({ message: 'Documento eliminado.' });
};
