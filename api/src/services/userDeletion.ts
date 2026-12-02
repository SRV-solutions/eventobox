import { Op } from 'sequelize';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import { Employee, Payslip, User } from '../models';
import { HttpError } from '../utils/http';
import { deleteByUrl, deletePrivateFile } from './storage';
import { personName } from './team';

/**
 * Borrado definitivo de una persona (desde Equipo o desde el Panel SRV). Sus recibos de sueldo se
 * borran con sus archivos (y su foto); las órdenes que creó quedan sin creador, el material a su cargo
 * sin responsable y la auditoría se conserva sin el usuario. No manda ningún mail.
 *
 * No se puede borrar: el propio usuario, un usuario del equipo de SRV (superadmin) ni el único
 * administrador activo de la empresa (se quedaría sin quien la administre).
 */
export const deleteTeamMember = async (user: User, opts: { requesterId: number }) => {
  if (user.id === opts.requesterId) throw new HttpError(400, 'No podés eliminar tu propio usuario.');
  if (user.isSuperAdmin) throw new HttpError(403, 'Es un usuario del equipo de SRV: no se puede eliminar desde acá.');
  if (user.roleId === env.adminRoleId && user.access === 'app' && !user.disabledAt) {
    const others = await User.count({
      where: { companyId: user.companyId, roleId: env.adminRoleId, access: 'app', disabledAt: null, id: { [Op.ne]: user.id } },
    });
    if (!others) throw new HttpError(409, 'Es el único administrador activo de la empresa: asigná otro antes de eliminarlo.');
  }

  const employee = await Employee.findOne({ where: { userId: user.id } });
  const payslips = employee ? await Payslip.findAll({ where: { employeeId: employee.id }, attributes: ['id', 'fileKey'] }) : [];
  const name = personName(user);
  const avatar = user.avatarUrl;
  await sequelize.transaction(async (transaction) => {
    if (employee) await employee.destroy({ transaction }); // los recibos caen en cascada
    await user.destroy({ transaction });
  });
  // Archivos: si alguno falla no se corta (la persona ya no existe).
  await Promise.allSettled([...payslips.map((s) => deletePrivateFile(s.fileKey)), deleteByUrl(avatar)]);
  return { name, payslips: payslips.length, message: `${name} fue eliminado${payslips.length ? ` junto con ${payslips.length} recibo(s)` : ''}.` };
};
