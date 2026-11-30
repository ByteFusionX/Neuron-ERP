import { Request, Response, NextFunction } from "express";
import Employee from "../models/employee.model";
import * as bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { startSession, refreshSession, endSession, revokeAllSessions, listSessions, revokeSession } from "../services/authSession.service";
import announcementModel from "../models/announcement.model";
import { activeForUser, hideInactiveCelebrations } from "../common/utils/announcementVisibility";
import { logAudit } from "../services/audit.service";

const employeeName = (e: any) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();
import enquiryModel from "../models/enquiry.model";
import quotationModel from "../models/quotation.model";
import categoryModel, { UserRole } from "../models/category.model";
import departmentModel from "../models/department.model";
import { newTrash } from "../controllers/trash.controller";
import {
  getAllReportedEmployees,
  getEmployeeData,
  getUSDRated,
} from "../common/utils/util";
import customerModel from "../models/customer.model";
import employeeModel from "../models/employee.model";
import mongoose from "mongoose";
import { listPurchaseBuyers } from "../services/purchaseBuyer.service";
import { requirePrivilege } from "../common/middlewares/privilege.middleware";
import { buildGridFilterMatch, GridFieldMap } from "../common/utils/grid-query";
const ObjectId = require("mongoose").Types.ObjectId;

export const getEmployees = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    // Anyone signed in gets the directory basics for pickers and names; the full record
    // (approval limits, extra privileges, targets...) only goes to those who can view employees.
    let fullAccess = false;
    const probe: any = { status: () => probe, json: () => probe };
    requirePrivilege("employee")(req, probe, () => { fullAccess = true; });
    const employees = await Employee.find(
      { isDeleted: { $ne: true }, isBlocked: { $ne: true } },
      fullAccess ? { password: 0 } : { employeeId: 1, firstName: 1, lastName: 1, category: 1, department: 1, email: 1 },
    )
      .collation({ locale: "en", strength: 2 })
      .sort({ firstName: 1, lastName: 1 })
      .populate("department");

    if (employees.length) {
      return res.status(200).json(employees);
    }
    return res.status(204).json();
  } catch (error) {
    next(error);
  }
};

export const getPresaleManagers = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    // Fetch employees and populate the 'category' and 'department' fields
    const employees = await Employee.aggregate([
      { $match: { isDeleted: { $ne: true }, isBlocked: { $ne: true } } },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: false } },
      { $match: { "category.privileges.assignedJob.viewReport": "all" } },
      {
        $project: {
          password: 0,
        },
      },

      { $sort: { firstName: 1, lastName: 1 } },
    ]);
    // An admin only counts as a presale manager when they head a department; other roles are unaffected.
    const headIds = new Set((await departmentModel.find({ departmentHead: { $ne: null } }, "departmentHead").lean()).map((d: any) => String(d.departmentHead)));
    const managers = employees.filter((e: any) => e.category?.role !== "admin" || headIds.has(String(e._id)));
    if (managers.length) {
      return res.status(200).json(managers);
    }
    return res.status(204).json(); // No content
  } catch (error) {
    next(error);
  }
};

export const getPresaleEngineers = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const employees = await Employee.aggregate([
      { $match: { isDeleted: { $ne: true }, isBlocked: { $ne: true } } },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: false } },
      { $match: { "category.privileges.assignedJob.viewReport": "assigned" } },
      {
        $project: {
          password: 0,
        },
      },

      { $sort: { firstName: 1, lastName: 1 } },
    ]);

    if (employees.length) {
      return res.status(200).json(employees);
    }
    return res.status(204).json();
  } catch (error) {
    next(error);
  }
};

export const getProcurementEmployees = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const employees = await Employee.aggregate([
      { $match: { isDeleted: { $ne: true }, isBlocked: { $ne: true } } },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: false } },
      { $match: { "category.privileges.purchase.viewReport": { $ne: "none" } } },
      {
        $project: {
          password: 0,
        },
      },
      { $sort: { firstName: 1, lastName: 1 } },
    ]);

    if (employees.length) {
      return res.status(200).json(employees);
    }
    return res.status(204).json();
  } catch (error) {
    next(error);
  }
};

// Buyers a job's purchase work can be allocated to: holders of the purchase "create" privilege, never a super admin.
export const getPurchaseBuyers = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    return res.status(200).json({ success: true, data: await listPurchaseBuyers() });
  } catch (error) {
    next(error);
  }
};

export const getEmployeesForCustomerTransfer = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const customerId = req.params.customerId;
    const userId = req.params.userId;

    if (!customerId) {
      return res.status(400).json({ message: "Customer ID is required" });
    }

    // Fetch the customer data to determine access criteria
    const customer = await customerModel.findOne({
      _id: new ObjectId(customerId),
    });
    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    const employeeAccess = (await employeeModel
      .findOne({ _id: new ObjectId(userId) })
      .populate("category")) as any;

    // Check if employeeAccess is null
    if (!employeeAccess) {
      return res.status(404).json({ message: "Employee not found" });
    }

    const reportedEmployee = await employeeModel.findOne({
      _id: employeeAccess.reportingTo,
    });

    if (employeeAccess?.category?.privileges?.employee?.viewReport == "none") {
      return res
        .status(200)
        .json(
          reportedEmployee && !reportedEmployee.isBlocked
            ? [reportedEmployee]
            : [],
        );
    }

    let accessFilter = {};

    switch (employeeAccess.category.privileges.employee.viewReport) {
      case "reported":
        accessFilter = { _id: { $in: await getAllReportedEmployees(userId) } };
        break;
      case "created":
        accessFilter = { createdBy: new ObjectId(userId) };
        break;
      case "createdAndReported":
        accessFilter = {
          $or: [
            { _id: { $in: await getAllReportedEmployees(userId) } },
            { createdBy: new ObjectId(userId) },
          ],
        };
        break;

      default:
        break;
    }

    // Fetch all employees
    let allEmployees = await Employee.aggregate([
      {
        $match: { ...accessFilter, isBlocked: { $ne: true } },
      },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: "$category" },
      { $project: { password: 0 } },
    ]);

    if (reportedEmployee && !reportedEmployee.isBlocked) {
      allEmployees = [...allEmployees, reportedEmployee];
    }

    const employeesWithoutAccess = await Promise.all(
      allEmployees.map(async (employee) => {
        // Check if the employee is in the sharedWith array
        const isShared = customer.sharedWith.some(
          (sharedEmployeeId) =>
            String(sharedEmployeeId) === String(employee._id),
        );
        if (isShared) {
          return { employee, hasAccess: true }; // Mark as having access
        }

        const privilege = employee?.category?.privileges?.customer?.viewReport;

        switch (privilege) {
          case "created":
            // Employee created the customer
            return {
              employee,
              hasAccess: String(customer.createdBy) === String(employee._id),
            };

          case "reported":
            // Employee reports to someone who created the customer
            const reportedEmployees = await getAllReportedEmployees(
              customer.createdBy,
            );
            return {
              employee,
              hasAccess: reportedEmployees.includes(employee._id.toString()),
            };

          case "createdAndReported":
            // Employee either created or reports to someone who created the customer
            const reportedAndCreated = [
              ...(await getAllReportedEmployees(customer.createdBy)),
              customer.createdBy.toString(),
            ];
            return {
              employee,
              hasAccess: reportedAndCreated.includes(employee._id.toString()),
            };

          default:
            // No explicit access privilege
            return { employee, hasAccess: true };
        }
      }),
    );

    // Filter out employees who have access
    const result = employeesWithoutAccess
      .filter(({ hasAccess }) => !hasAccess) // Keep employees without access
      .map(({ employee }) => employee); // Extract the employee objects

    if (result.length) {
      return res.status(200).json(result);
    }

    return res
      .status(204)
      .json({ message: "All employees have access to the customer" });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const isEmployeePresent = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const employeeCount = await Employee.countDocuments({
      isDeleted: { $ne: true },
    });
    const categoryCount = await categoryModel.countDocuments();
    const departmentCount = await departmentModel.countDocuments();

    if (employeeCount > 0) {
      return res.status(200).json({ exists: true });
    }

    return res.status(200).json({ exists: false });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const getEmployeeByEmployeeId = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    let { access, userId } = req.query;
    let employeeId = req.params.employeeId;
    let accessFilter = {};

    switch (access) {
      case "reported":
        accessFilter = { _id: { $in: await getAllReportedEmployees(userId) } };
        break;
      case "created":
        accessFilter = { createdBy: new ObjectId(userId) };
        break;
      case "createdAndReported":
        accessFilter = {
          $or: [
            { _id: { $in: await getAllReportedEmployees(userId) } },
            { createdBy: new ObjectId(userId) },
          ],
        };
        break;

      default:
        break;
    }

    const matchFilters = {
      employeeId: employeeId,
      isDeleted: { $ne: true },
    };
    const filters = { $and: [matchFilters, accessFilter] };
    const employeeExist = await Employee.findOne({
      employeeId: employeeId,
      isDeleted: { $ne: true },
    });

    if (employeeExist) {
      const employeeData = await Employee.aggregate([
        {
          $match: filters,
        },
        {
          $lookup: {
            from: "internaldepartments",
            localField: "department",
            foreignField: "_id",
            as: "department",
          },
        },
        {
          $lookup: {
            from: "categories",
            localField: "category",
            foreignField: "_id",
            as: "category",
          },
        },
        {
          $lookup: {
            from: "employees",
            localField: "reportingTo",
            foreignField: "_id",
            as: "reportingTo",
          },
        },
        {
          $unwind: "$department",
        },
        {
          $unwind: "$reportingTo",
        },
        {
          $unwind: "$category",
        },
        {
          $project: { password: 0 },
        },
      ]);

      // Aggregation ignores select:false, so strip pay data unless permitted.
      if (
        employeeData[0] &&
        !canViewCompensation(await getEmployeeData(req.user))
      ) {
        delete employeeData[0].compensation;
      }

      if (employeeData[0]) {
        return res
          .status(200)
          .json({ access: true, employeeData: employeeData[0] });
      } else {
        return res.status(200).json({ access: false });
      }
    }

    return res.status(204).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

/** Employee grid column key -> field (name and status are built only when a filter needs them). */
const EMPLOYEE_GRID_FIELDS: GridFieldMap = {
  employeeId: { path: 'employeeId' },
  firstName: { path: '_fullName' },
  designation: { path: 'designation' },
  department: { path: 'department', type: 'id' },
  email: { path: 'email' },
  contactNo: { path: 'contactNo' },
  dateOfJoining: { path: 'dateOfJoining', type: 'date' },
  status: { path: '_status' },
};

export const getFilteredEmployees = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    let { page, row, search, access, userId, department, status, sortKey, sortDir, filters: gridFilterList } = req.body;
    // Column filters from the grid ("is" / "is not" picks, date "on" days or ranges).
    const gridMatch = buildGridFilterMatch(gridFilterList, EMPLOYEE_GRID_FIELDS);
    const gridStages: any[] = gridMatch ? [
      {
        $addFields: {
          _fullName: { $trim: { input: { $concat: [{ $ifNull: ['$firstName', ''] }, ' ', { $ifNull: ['$lastName', ''] }] } } },
          // The Status column's filter values.
          _status: { $cond: [{ $eq: ['$isBlocked', true] }, 'blocked', 'active'] },
        },
      },
      { $match: gridMatch },
      { $project: { _fullName: 0, _status: 0 } },
    ] : [];
    search = search ?? "";
    let skipNum: number = (page - 1) * row;
    let searchRegex = search.split("").join("\\s*");
    let fullNameRegex = new RegExp(searchRegex, "i");
    let total: number = 0;

    let matchFilters = {
      isDeleted: { $ne: true },
      $or: [
        {
          $expr: {
            $regexMatch: {
              input: { $concat: ["$firstName", " ", "$lastName"] },
              regex: fullNameRegex,
            },
          },
        },
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } },
        { employeeId: { $regex: search, $options: "i" } },
      ],
    };

    let accessFilter = {};
    switch (access) {
      case "reported":
        accessFilter = { _id: { $in: await getAllReportedEmployees(userId) } };
        break;
      case "created":
        accessFilter = { createdBy: new ObjectId(userId) };
        break;
      case "createdAndReported":
        accessFilter = {
          $or: [
            { _id: { $in: await getAllReportedEmployees(userId) } },
            { createdBy: new ObjectId(userId) },
          ],
        };
        break;
      default:
        break;
    }

    const extraFilter: Record<string, any> = {};
    if (department && mongoose.isValidObjectId(department)) {
      extraFilter.department = new ObjectId(department);
    }
    if (status === "blocked") extraFilter.isBlocked = true;
    if (status === "active") extraFilter.isBlocked = { $ne: true };

    const filters = { $and: [matchFilters, accessFilter, extraFilter] };

    // Only plain fields are sortable, since the sort runs before the joins below.
    const sortable = ["employeeId", "firstName", "email", "designation", "dateOfJoining"];
    const sortStage: Record<string, 1 | -1> = sortable.includes(sortKey)
      ? { [sortKey]: sortDir === "desc" ? -1 : 1 }
      : { createdDate: -1, _id: -1 };

    await Employee.aggregate([
      {
        $match: filters,
      },
      ...gridStages,
      {
        $group: { _id: null, total: { $sum: 1 } },
      },
      {
        $project: { total: 1, _id: 0 },
      },
    ])
      .exec()
      .then((result: { total: number }[]) => {
        if (result && result.length > 0) {
          total = result[0].total;
        }
      });

    const qatarUsdRate = await getUSDRated();

    const employeeData = await Employee.aggregate([
      {
        $match: filters,
      },
      ...gridStages,
      { $sort: sortStage },
      {
        $skip: skipNum,
      },
      {
        $limit: row,
      },
      {
        $lookup: {
          from: "internaldepartments",
          localField: "department",
          foreignField: "_id",
          as: "department",
        },
      },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      {
        $unwind: {
          path: "$department",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $unwind: {
          path: "$category",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "employees",
          localField: "reportingTo",
          foreignField: "_id",
          as: "reportingTo",
        },
      },
      {
        $unwind: {
          path: "$reportingTo",
          preserveNullAndEmptyArrays: true,
        },
      },
      { $sort: sortStage },
      // aggregate ignores select:false, so pay data and hashes are stripped here.
      { $project: { password: 0, compensation: 0 } },
    ]);
    if (!employeeData || !total)
      return res.status(204).json({ err: "No data found" });
    return res.status(200).json({ total: total, employees: employeeData });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

const canViewCompensation = (actor: any): boolean =>
  !!actor &&
  (/^superadmin$/i.test(String(actor.category?.role ?? '')) ||
    actor.category?.privileges?.employee?.viewCompensation === true);

// Records a promotion/transfer only when designation, department or manager actually changed.
const buildHistoryEntry = (existing: any, body: any, changedBy: any) => {
  const same = (a: any, b: any) => String(a ?? "") === String(b ?? "");
  const changed =
    (body.designation !== undefined && !same(existing.designation, body.designation)) ||
    (body.department !== undefined && !same(existing.department, body.department)) ||
    (body.reportingTo !== undefined && !same(existing.reportingTo, body.reportingTo));
  if (!changed) return null;

  return {
    effectiveDate: body.effectiveDate ? new Date(body.effectiveDate) : new Date(),
    fromDesignation: existing.designation,
    toDesignation: body.designation ?? existing.designation,
    fromDepartment: existing.department,
    toDepartment: body.department ?? existing.department,
    fromReportingTo: existing.reportingTo ?? null,
    toReportingTo: body.reportingTo !== undefined ? body.reportingTo : existing.reportingTo ?? null,
    reason: body.changeReason,
    changedBy,
    changedAt: new Date(),
  };
};

// True when making `managerId` the manager of `employeeId` would loop (self, or manager already reports up to employee).
const createsReportingLoop = async (employeeId: string, managerId: string): Promise<boolean> => {
  const seen = new Set<string>();
  let current: string | null = managerId;
  while (current && !seen.has(current)) {
    if (current === employeeId) return true;
    seen.add(current);
    const next: any = await Employee.findById(current, "reportingTo").lean();
    current = next?.reportingTo ? String(next.reportingTo) : null;
  }
  return false;
};

export const createEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    let employeeId: string = await generateEmployeeId();
    const employeeData = req.body;
    employeeData.employeeId = employeeId;
    delete employeeData.employmentHistory;
    if (!canViewCompensation(await getEmployeeData(req.user))) {
      delete employeeData.compensation;
    }

    const employee = new Employee(employeeData);

    const saveEmployee = await (
      await employee.save()
    ).populate("category department reportingTo");
    if (saveEmployee) {
      await logAudit(req, { entityType: 'employee', entityId: saveEmployee._id, entityLabel: employeeName(saveEmployee), action: 'created', summary: `Employee ${employeeName(saveEmployee)} created` });
      return res.status(200).json(saveEmployee);
    }
    return res.status(502).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const getPasswordForEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = req.params.id;
    const employee = await Employee.findById(id);
    return res.status(502).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const editEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const updatedEmployeeData = { ...req.body };
    const employeeId = req.body.employeeId;

    delete updatedEmployeeData.password;
    delete updatedEmployeeData.employeeId;
    delete updatedEmployeeData.employmentHistory;
    delete updatedEmployeeData.effectiveDate;
    delete updatedEmployeeData.changeReason;
    delete updatedEmployeeData.compensation;

    const { password } = req.body;
    if (password) {
      const hashedPassword = await bcrypt.hash(password, 10);
      updatedEmployeeData.password = hashedPassword;
    }

    const actor = await getEmployeeData(req.user);

    // Compensation is HR-only: silently ignored for anyone without the privilege.
    if (req.body.compensation && canViewCompensation(actor)) {
      const { costRatePerHour, billingRate } = req.body.compensation;
      if (costRatePerHour !== undefined) {
        updatedEmployeeData["compensation.costRatePerHour"] = costRatePerHour;
      }
      if (billingRate !== undefined) {
        updatedEmployeeData["compensation.billingRate"] = billingRate;
      }
    }

    const existing = await Employee.findOne({
      _id: employeeId,
      isDeleted: { $ne: true },
    });
    if (existing && updatedEmployeeData.reportingTo) {
      if (await createsReportingLoop(String(existing._id), String(updatedEmployeeData.reportingTo))) {
        return res.status(400).json({ message: "Reports-to would create a reporting loop" });
      }
    }
    const update: any = { $set: updatedEmployeeData };
    const historyEntry = existing
      ? buildHistoryEntry(existing, req.body, actor?._id)
      : null;
    if (historyEntry) {
      update.$push = { employmentHistory: historyEntry };
    }

    const saveEmployeeEdit = await Employee.findOneAndUpdate(
      {
        _id: employeeId,
        isDeleted: { $ne: true },
      },
      update,
      { new: true },
    ).populate("category department reportingTo");

    if (saveEmployeeEdit) {
      if (existing && updatedEmployeeData.category && String(existing.category) !== String(updatedEmployeeData.category)) {
        const roleName = (saveEmployeeEdit.category as any)?.categoryName;
        await logAudit(req, { entityType: 'employee', entityId: saveEmployeeEdit._id, entityLabel: employeeName(saveEmployeeEdit), action: 'role-changed', summary: roleName ? `Role changed to ${roleName}` : 'Role changed' });
      }
      return res.status(200).json(saveEmployeeEdit);
    }
    return res.status(502).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const setTarget = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { year, salesRevenue, grossProfit } = req.body;

    const employeeId = req.params.employeeId;

    const existingTarget = await Employee.findOne({
      _id: employeeId,
      targets: {
        $elemMatch: {
          year: year,
        },
      },
    });

    if (existingTarget) {
      return res.status(409).json({
        message: `A target with year ${year} already exists.`,
      });
    }

    const employeeTargetUpdate = await Employee.findOneAndUpdate(
      { _id: employeeId },
      {
        $push: {
          targets: {
            year,
            salesRevenue,
            grossProfit,
          },
        },
      },
      { upsert: true, new: true },
    );

    if (employeeTargetUpdate) {
      return res.status(200).json(employeeTargetUpdate.targets);
    }
    return res.status(204).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const updateTarget = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const target = req.body;
    const employeeId = req.params.employeeId;
    const targetId = req.params.targetId;

    // Validate targetId
    if (!mongoose.Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: "Invalid target ID" });
    }
    const targetObjectId = new mongoose.Types.ObjectId(targetId);

    // Find the employee
    const employee = await Employee.findById(employeeId);
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }

    // Check for duplicate year in other targets (excluding the current target)
    const isDuplicate = employee.targets.some(
      (t) =>
        t._id.toString() === targetObjectId.toString() &&
        t.year === target.year,
    );

    if (isDuplicate) {
      return res.status(409).json({
        message: `A target with year ${target.year} already exists.`,
      });
    }

    // Proceed to update the target
    const updatedEmployee = await Employee.findOneAndUpdate(
      {
        _id: employeeId,
        "targets._id": targetObjectId,
      },
      {
        $set: { "targets.$": { ...target, _id: targetObjectId } },
      },
      { new: true },
    );

    if (!updatedEmployee) {
      return res.status(404).json({ message: "Target not found" });
    }

    return res.status(200).json(updatedEmployee.targets);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

const generateEmployeeId = async () => {
  try {
    const lastEmployee = await Employee.findOne(
      {},
      {},
      { sort: { employeeId: -1 } },
    );
    let lastEmployeeId: String;

    if (lastEmployee) {
      lastEmployeeId = lastEmployee.employeeId;
    }

    if (lastEmployee && lastEmployeeId) {
      const IdNumber = lastEmployeeId.split("-");
      const incrementedNum = parseInt(IdNumber[1]) + 1;
      return `NT-${incrementedNum}`;
    } else {
      return "NT-1100";
    }
  } catch (error) {
    console.log(error);
  }
};

// employeeId/password login (the active login). Azure AD login lives in loginWithMicrosoft.
export const login = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  // Login is Azure-only now: this route is disabled (code kept). Set ALLOW_PASSWORD_LOGIN=true to re-enable.
  if (process.env.ALLOW_PASSWORD_LOGIN !== "true") {
    return res.status(410).send({ message: "Password login is disabled. Sign in with Microsoft." });
  }
  try {
    const { employeeId, password } = req.body;

    const employee = await Employee.findOne({
      employeeId: employeeId,
      isDeleted: { $ne: true },
      isBlocked: { $ne: true },
    }).select("+password");

    if (!employee) {
      return res.send({ employeeNotFoundError: true });
    }

    // Supports both bcrypt-hashed passwords (set via the app) and plaintext
    // passwords (e.g. set by hand directly in MongoDB).
    const isBcryptHash = /^\$2[aby]\$\d{2}\$/.test(employee.password || "");
    const passwordMatch = isBcryptHash
      ? await bcrypt.compare(password, employee.password)
      : password === employee.password;

    if (!passwordMatch) {
      return res.send({ passwordNotMatchError: true });
    }

    const token = await startSession(req, res, employee);
    await Employee.updateOne({ _id: employee._id }, { $set: { lastLoginAt: new Date() } });

    const employeeData = await Employee.findById(employee._id, {
      password: 0,
    }).populate("category");

    res.status(200).json({ token, employeeData });
  } catch (error) {
    console.log(error);
    return next(error);
  }
};

export const loginWithMicrosoft = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    // employee.router.ts gates this route on passport's Azure AD bearer
    // strategy, so req.user is the verified Microsoft access token claims.
    const azureToken = req.user as any;
    const oid = typeof azureToken.oid === "string" ? azureToken.oid.trim() : "";
    const tenantId = process.env.MICROSOFT_TENANT_ID;

    if (!oid) {
      return res.status(401).json({ message: "Microsoft token does not contain a user object ID" });
    }

    if (tenantId && azureToken.tid !== tenantId) {
      console.warn(`Microsoft login rejected: tenant ${azureToken.tid} (oid ${oid})`);
      return res.status(401).json({ message: "Microsoft token is from a different tenant" });
    }

    const activeFilter = { isDeleted: { $ne: true }, isBlocked: { $ne: true } };
    let employee = await Employee.findOne({ microsoftId: oid, ...activeFilter }).select("+password");

    if (!employee) {
      // upn / preferred_username are set by Entra; the optional email claim is not guaranteed verified.
      const tokenEmail = azureToken.upn || azureToken.preferred_username || azureToken.email;
      const email = typeof tokenEmail === "string" ? tokenEmail.trim() : "";

      if (!email) {
        console.warn(`Microsoft login failed: no email claim (oid ${oid})`);
        return res.send({ employeeNotFoundError: true, reason: "noEmail" });
      }

      const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const emailFilter = {
        email: { $regex: `^\\s*${escapedEmail}\\s*$`, $options: "i" },
        ...activeFilter,
      };

      const matches = await Employee.find(emailFilter).select("_id").limit(2).lean();

      if (matches.length > 1) {
        console.warn(`Microsoft login failed: ambiguous email ${email} (oid ${oid})`);
        return res.send({ employeeNotFoundError: true, reason: "ambiguousEmail" });
      }

      if (matches.length === 0) {
        const inactive = await Employee.exists({
          email: emailFilter.email,
          $or: [{ isDeleted: true }, { isBlocked: true }],
        });
        console.warn(`Microsoft login failed: ${inactive ? "blocked/deleted" : "no employee for"} ${email} (oid ${oid})`);
        return res.send({ employeeNotFoundError: true, reason: inactive ? "blocked" : "notFound" });
      }

      // Auto-link only when exactly one employee owns this email and has no other Microsoft account.
      employee = await Employee.findOneAndUpdate(
        { _id: matches[0]._id, microsoftId: { $in: [null, ""] } },
        { $set: { microsoftId: oid } },
        { new: true },
      ).select("+password");

      if (!employee) {
        console.warn(`Microsoft login failed: ${email} already linked to a different Microsoft account (oid ${oid})`);
        return res.send({ employeeNotFoundError: true, reason: "linkedElsewhere" });
      }
    }

    const token = await startSession(req, res, employee);
    await Employee.updateOne({ _id: employee._id }, { $set: { lastLoginAt: new Date() } });

    const employeeData = await Employee.findById(employee._id, {
      password: 0,
    }).populate("category");

    res.status(200).json({ token, employeeData });
  } catch (error) {
    console.log(error);
    return next(error);
  }
};

// Admin recovery path for the case the auto-link in `login` can never handle:
// the employee's ERP email doesn't match their Azure identity (or their Azure
// identity changed), so first-sign-in linking never fires and they're stuck.
// Body: { microsoftId: string | null } — null clears an existing link.
export const setEmployeeMicrosoftId = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { employeeId } = req.params;
    const { microsoftId } = req.body ?? {};

    if (microsoftId !== null && (typeof microsoftId !== "string" || !microsoftId.trim())) {
      return res.status(400).json({ message: "microsoftId must be a non-empty string or null" });
    }

    if (microsoftId) {
      const conflict = await Employee.findOne({
        microsoftId,
        _id: { $ne: employeeId },
        isDeleted: { $ne: true },
      });
      if (conflict) {
        return res.status(409).json({
          message: `This Microsoft account is already linked to ${conflict.firstName} ${conflict.lastName}`,
        });
      }
    }

    const update = microsoftId
      ? { $set: { microsoftId } }
      : { $unset: { microsoftId: "" } };

    const employee = await Employee.findOneAndUpdate(
      { _id: employeeId, isDeleted: { $ne: true } },
      update,
      { new: true, projection: { microsoftId: 1, firstName: 1, lastName: 1 } },
    );
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }
    return res.status(200).json({ microsoftId: employee.microsoftId ?? null });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const getEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userData = await getEmployeeData(req.user);
    const employeeData = userData;

    if (employeeData) return res.status(200).json(employeeData);

    return res.status(401).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const getNotificationCounts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userData = await getEmployeeData(req.user);
    const employee = userData;
    const userId = employee._id;
    const userCategoryId = employee.category;

    // Updated announcement count query
    // Live announcements for this user that they have not read yet (viewedBy holds string ids)
    const announcementCount = await announcementModel.countDocuments({
      $and: [
        activeForUser(String(userId), String(userCategoryId?._id || userCategoryId)),
        await hideInactiveCelebrations(),
        { viewedBy: { $ne: String(userId) } },
      ],
    });

    const assignedJobCount = await enquiryModel.countDocuments({
      "preSale.presalePerson": new ObjectId(userId),
      $or: [
        { "preSale.seenbyEmployee": false },
        {
          $and: [
            { "preSale.feedback.seenByFeedbackRequester": false },
            { "preSale.feedback.feedback": { $exists: true } },
          ],
        },
      ],
    });

    const reAssignedJobCount = await enquiryModel.countDocuments({
      reAssigned: new ObjectId(userId),
      reAssignedSeen: false,
    });

    const dealSheetCount = await quotationModel.countDocuments({
      "dealData.status": "pending",
      "dealData.seenByApprover": false,
    });

    const feedbackCount = await enquiryModel.countDocuments({
      "preSale.feedback.employeeId": new ObjectId(userId),
      "preSale.feedback.seenByFeedbackProvider": false,
      "preSale.feedback.feedback": { $exists: false },
    });

    // Same quotes the list highlights as "deal sheet update not seen yet": deleted and superseded revisions don't count.
    const quotationCount = await quotationModel.countDocuments({
      createdBy: new ObjectId(userId),
      isDeleted: { $ne: true },
      status: { $ne: "revised" },
      "dealData.seenedBySalsePerson": false,
    });

    const enquiryCount = await enquiryModel.countDocuments({
      salesPerson: new ObjectId(userId),
      "preSale.seenbySalesPerson": false,
      status: "Work In Progress",
    });

    const employeeCount = {
      announcementCount,
      assignedJobCount,
      reAssignedJobCount,
      dealSheetCount,
      feedbackCount,
      quotationCount,
      enquiryCount,
    };

    if (employeeCount) return res.status(200).json(employeeCount);
    return res.status(502).json();
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const deleteEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { dataId, employeeId } = req.body;

    // Check if employee exists and isn't already deleted
    const employee = await Employee.findOne({
      _id: dataId,
    });

    if (!employee) {
      return res.status(404).json({
        message: "Employee not found or already deleted",
      });
    }

    // Soft delete the employee
    await Employee.findByIdAndUpdate(dataId, {
      isDeleted: true,
    });

    newTrash("Employee", dataId, employeeId);
    await logAudit(req, { entityType: 'employee', entityId: employee._id, entityLabel: employeeName(employee), action: 'deleted', summary: `Employee ${employeeName(employee)} deleted` });

    return res.status(200).json({
      success: true,
      message: "Employee deleted successfully",
    });
  } catch (error) {
    next(error);
  }
};

export const setEmployeeApprovalLimit = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { employeeId } = req.params;
    const toLimit = (v: unknown, max: number): number | null | undefined => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
    };
    const maxAmount = toLimit(req.body?.maxAmount, Number.MAX_SAFE_INTEGER);
    const maxDiscountPercent = toLimit(req.body?.maxDiscountPercent, 100);
    if (maxAmount === undefined || maxDiscountPercent === undefined) {
      return res.status(400).json({
        message: "Amount must be 0 or more and discount must be between 0 and 100",
      });
    }

    const employee = await Employee.findByIdAndUpdate(
      employeeId,
      { $set: { approvalLimit: { maxAmount, maxDiscountPercent } } },
      { new: true, projection: { approvalLimit: 1, firstName: 1, lastName: 1 } },
    );
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }
    await logAudit(req, {
      entityType: 'employee', entityId: employee._id, entityLabel: employeeName(employee), action: 'approval-limit-changed',
      summary: `Approval limit set to ${maxAmount ?? 'no limit'} amount, ${maxDiscountPercent ?? 'no limit'}% discount`,
    });
    return res.status(200).json(employee.approvalLimit);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

// Sets or clears one individual privilege flag for this employee, on top of their role.
// Body: { modulePath: "dealSheet" | "purchase.canApprovePR" | ..., action?: "canApprovePR", value: boolean }.
// modulePath may itself already be the leaf key (e.g. "dealSheet") when the role's privilege
// for that module has no sub-actions (a plain boolean), in which case `action` is omitted.
export const setEmployeeExtraPrivilege = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { employeeId } = req.params;
    const { modulePath, action, value } = req.body ?? {};
    if (!modulePath || typeof modulePath !== "string") {
      return res.status(400).json({ message: "modulePath is required" });
    }
    if (typeof value !== "boolean") {
      return res.status(400).json({ message: "value must be a boolean" });
    }

    const fullPath = action ? `${modulePath}.${action}` : modulePath;
    const fieldPath = `extraPrivileges.${fullPath}`;

    // A grant saved before dealSheet was split into actions is a bare `true`; Mongo can't set a
    // field under a boolean, so expand it to the actions it used to cover first.
    if (action && modulePath === "dealSheet") {
      await Employee.updateOne(
        { _id: employeeId, "extraPrivileges.dealSheet": { $type: "bool" } },
        [{ $set: { "extraPrivileges.dealSheet": { $cond: [
          "$extraPrivileges.dealSheet",
          { approve: true, reject: true, revoke: true, update: true },
          {},
        ] } } }],
      );
    }

    const update = value === false
      ? { $unset: { [fieldPath]: "" } }
      : { $set: { [fieldPath]: true } };

    const employee = await Employee.findByIdAndUpdate(
      employeeId,
      update,
      { new: true, projection: { extraPrivileges: 1, firstName: 1, lastName: 1 } },
    );
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }
    await logAudit(req, {
      entityType: 'employee', entityId: employee._id, entityLabel: employeeName(employee), action: value ? 'privilege-granted' : 'privilege-revoked',
      summary: `Individual privilege ${fullPath} ${value ? 'granted' : 'revoked'}`,
    });
    return res.status(200).json(employee.extraPrivileges ?? {});
  } catch (error) {
    console.log(error);
    next(error);
  }
};

// Sets the time period for this employee's individual grants. Body: { days: number | null }.
// days = whole number of days from now; null clears the expiry (grants never lapse).
export const setEmployeeExtraPrivilegeExpiry = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { employeeId } = req.params;
    const { days } = req.body ?? {};
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      return res.status(400).json({ message: "days must be a whole number between 1 and 3650, or null" });
    }
    const expiresAt = days === null ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const employee = await Employee.findByIdAndUpdate(
      employeeId,
      { $set: { extraPrivilegesExpiresAt: expiresAt } },
      { new: true, projection: { extraPrivilegesExpiresAt: 1 } },
    );
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }
    return res.status(200).json({ expiresAt: employee.extraPrivilegesExpiresAt ?? null });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const blockEmployee = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { employeeId } = req.params;
    const employee = await Employee.findOne({ _id: employeeId });
    if (employee) {
      let isBlocked = employee.isBlocked ? false : true;
      await Employee.findByIdAndUpdate(
        employeeId,
        { isBlocked: isBlocked },
        { new: true },
      );
      if (isBlocked) {
        // Block deletes nothing: celebration posts are hidden at read time, push subscriptions are kept (unused while blocked).
        // Force logout now: revoke refresh sessions (renewal fails) and drop live sockets (open tabs react at once).
        await revokeAllSessions(employee._id, { keepPushSubscriptions: true });
      }
      await logAudit(req, { entityType: 'employee', entityId: employee._id, entityLabel: employeeName(employee), action: isBlocked ? 'blocked' : 'unblocked', summary: `Employee ${isBlocked ? 'blocked' : 'unblocked'}` });
      return res.status(200).json({ isBlocked });
    } else {
      return res.status(404).json({ message: "Employee not found" });
    }
  } catch (error) {
    console.log(error);
    next(error);
  }
};

// Silent session renewal: the httpOnly refresh cookie is rotated and a new access token returned.
export const refreshToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = await refreshSession(req, res);
    if (!token) return res.status(401).json({ message: "Session expired" });
    return res.status(200).json({ token });
  } catch (error) {
    return next(error);
  }
};

export const logout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await endSession(req, res);
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

// Sign out of every device for the calling employee.
export const revokeMySessions = async (req: any, res: Response, next: NextFunction) => {
  try {
    await revokeAllSessions(req.user.id);
    await endSession(req, res);
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

export const getMySessions = async (req: any, res: Response, next: NextFunction) => {
  try {
    return res.status(200).json(await listSessions(req, req.user.id));
  } catch (error) {
    return next(error);
  }
};

export const revokeMySession = async (req: any, res: Response, next: NextFunction) => {
  try {
    const ok = await revokeSession(req, res, req.user.id, String(req.params.id));
    return ok ? res.status(200).json({ success: true }) : res.status(404).json({ message: "Session not found" });
  } catch (error) {
    return next(error);
  }
};
