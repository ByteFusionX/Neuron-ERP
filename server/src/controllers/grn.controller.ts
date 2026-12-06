import { Request, Response } from "express";
import GRN from "../models/grn.model";
import PurchaseOrder from "../models/purchaseOrder.model";
import { post as postStock, reserve as reserveStock } from "../services/stock.service";
import Job from "../models/job.model";
import Product from "../models/products.model";
import PurchaseRequest from "../models/purchaseRequest.model";
import mongoose from "mongoose";
import { getEmployeeData, listScopeFilter } from "../common/utils/util";
import { buildGridFilterMatch, GridFieldMap } from "../common/utils/grid-query";
import { checkAndUpdateJobCompletionStatus } from "./job.controller";
import { deleteFileFromAws, uploadFileToAws } from "../common/aws-connect";
import { issueDocNo, peekDocNo } from "../services/docNumber.service";
import { createNotificationWithPrivileges } from "./notification.controller";
import { Server } from "socket.io";
import { StockHold } from "../models/stockHold.model";
import Warehouse from "../models/warehouse.model";
import { logAudit } from "../services/audit.service";
import { notify } from "../services/notify.service";
import { billingRecipients, jobOwnerOf, onlyViewers, recipientsExcluding, safely } from "../services/workflowNotify.service";

const logGrnAudit = (req: Request, grn: any, action: string, summary: string, changes?: { label: string; from?: string; to?: string }[]) =>
  logAudit(req, { entityType: 'grn', entityId: grn._id, entityLabel: grn.grnNo, action, summary, changes });

const nextGRNNo = async () => {
  return issueDocNo('GRN');
};

// Derive existing records too; no database migration or read-time writes are needed.
const attachReceiptStatuses = async (receipts: any[]) => {
  const ids = [...new Set(receipts.map(g => String(g.purchaseOrderId?._id || g.purchaseOrderId)).filter(id => mongoose.Types.ObjectId.isValid(id)))];
  if (!ids.length) return;
  const objectIds = ids.map(id => new mongoose.Types.ObjectId(id));
  const [totals, orders] = await Promise.all([
    GRN.aggregate([
      { $match: { purchaseOrderId: { $in: objectIds }, isDeleted: { $ne: true } } },
      { $group: { _id: '$purchaseOrderId', received: { $sum: { $sum: '$items.receivedQty' } }, accepted: { $sum: { $sum: '$items.acceptedQty' } } } }
    ]),
    PurchaseOrder.find({ _id: { $in: objectIds } }).select('poStatus').lean()
  ]);
  for (const receipt of receipts) {
    const id = String(receipt.purchaseOrderId?._id || receipt.purchaseOrderId);
    const total = totals.find(t => String(t._id) === id);
    const closed = orders.some(order => String(order._id) === id && order.poStatus === 'Closed');
    receipt.receiptStatus = !total || total.received <= 0 ? 'Not Received'
      : total.accepted <= 0 ? 'Fully Rejected' : closed ? 'Fully Received' : 'Partially Received';
  }
};

// Preview only: the number is taken when the GRN is saved, so opening the form no longer uses one up.
export const generateGRNNumber = async (req: Request, res: Response) => {
  try {
    return res.status(200).json({ grn: await peekDocNo('GRN') });
  } catch (error: any) {
    return res.status(500).json({ message: error.message || 'Failed to generate GRN number' });
  }
};

type GrnStockContext = {
  grn: any; grnNo: string; purchaseOrder: any; purchaseOrderId: any; populatedPurchaseOrder: any;
  warehouse: any; quarantineWarehouse: any; derivedJobId: any; grnDate: any; employee: any;
  warnings: string[]; stockNotes: string[];
};

/** Post one GRN line's accepted qty to stock (reserved for the job) and its rejected qty to quarantine. */
const postGrnLineStock = async (ctx: GrnStockContext, grnItem: any, i: number, acceptedQty: number, rejectedQty: number) => {
  const { grn, grnNo, purchaseOrder, purchaseOrderId, populatedPurchaseOrder, warehouse, quarantineWarehouse, derivedJobId, grnDate, employee, warnings, stockNotes } = ctx;
  if (acceptedQty <= 0 && rejectedQty <= 0) return;

  const description = String(grnItem.itemDescription || '').trim();
  const clean = (v: any) => { const t = String(v ?? '').trim(); return t === '-' ? '' : t; };
  const partNoStr = clean(typeof grnItem.partNo === 'string' ? grnItem.partNo : grnItem.partNo?.partNo);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = (s: string) => new RegExp(`^${escape(s)}$`, 'i');
  const lpoPartId = (lpoItem: any) => String(lpoItem.partNo?._id || lpoItem.partNo || '');

  // Item code first. The code on the GRN line (or the one the LPO line carries) identifies the product;
  // the product identifies the LPO line. The description is only a fallback for older lines with no code.
  const lpoByDescription = (purchaseOrder.items || []).find((lpoItem: any) =>
    lpoItem.detail && description && lpoItem.detail.trim().toLowerCase() === description.toLowerCase());
  const itemCodeStr = clean(grnItem.itemCode) || clean(lpoByDescription?.itemCode);

  let codeProduct: any = null;
  if (itemCodeStr) {
    codeProduct = await Product.findOne({ itemCode: exact(itemCodeStr), isDeleted: { $ne: true } });
  }
  if (!codeProduct && partNoStr) {
    codeProduct = await Product.findOne({ partNo: exact(partNoStr), isDeleted: { $ne: true } });
  }

  let matchingLpoItem: any = null;
  if (itemCodeStr) {
    matchingLpoItem = (purchaseOrder.items || []).find((lpoItem: any) => clean(lpoItem.itemCode).toLowerCase() === itemCodeStr.toLowerCase());
  }
  if (!matchingLpoItem && codeProduct) {
    matchingLpoItem = (purchaseOrder.items || []).find((lpoItem: any) => lpoPartId(lpoItem) === String(codeProduct._id));
  }
  if (!matchingLpoItem) matchingLpoItem = lpoByDescription;

  if (!matchingLpoItem) {
    warnings.push(`"${description}" was not added to stock: it does not match any line on the LPO`);
    return;
  }

  // Product: the item code, then the LPO line's link, then an exact description match. Lines with
  // no matching product are skipped with a warning; GRN never creates products.
  let product: any = codeProduct
    || (matchingLpoItem.partNo ? await Product.findOne({ _id: matchingLpoItem.partNo?._id || matchingLpoItem.partNo, isDeleted: { $ne: true } }) : null);
  if (!product && description) {
    product = await Product.findOne({ productDescription: exact(description), isDeleted: { $ne: true } });
  }
  if (!product) {
    warnings.push(`"${description}" was not added to stock: it is not in the product catalogue`);
    return;
  }
  if (!product.itemCode) {
    warnings.push(`"${description}" is linked to a product with no item code`);
  }

  // Keep the code on the GRN line, and on the LPO line if it was raised before lines carried one.
  await GRN.updateOne({ _id: grn._id }, { $set: { [`items.${i}.itemCode`]: product.itemCode || '', ...(partNoStr || !product.partNo ? {} : { [`items.${i}.partNo`]: product.partNo }) } });
  const lineIndex = purchaseOrder.items.indexOf(matchingLpoItem);
  const lpoPatch: any = {};
  if (!matchingLpoItem.partNo) lpoPatch[`items.${lineIndex}.partNo`] = product._id;
  if (!clean(matchingLpoItem.itemCode) && product.itemCode) lpoPatch[`items.${lineIndex}.itemCode`] = product.itemCode;
  if (!clean(matchingLpoItem.productPartNo) && product.partNo) lpoPatch[`items.${lineIndex}.productPartNo`] = product.partNo;
  if (lineIndex >= 0 && Object.keys(lpoPatch).length) {
    await PurchaseOrder.updateOne({ _id: purchaseOrderId }, { $set: lpoPatch });
    if (!matchingLpoItem.partNo) matchingLpoItem.partNo = product._id;
  }

  const unitCost = Number(matchingLpoItem.unitCost) || 0;

  const commonStockData = {
    product: product._id,
    unitCost,
    referenceType: 'GRN',
    referenceId: grn._id,
    referenceNo: grnNo,
    supplier: populatedPurchaseOrder?.supplierId?._id || populatedPurchaseOrder?.supplierId,
    lpoNo: populatedPurchaseOrder?.poNo || undefined,
    remarks: grnItem.remarks,
    movementDate: new Date(grnDate),
    createdBy: employee._id,
  };

  if (!warehouse) {
    // No receiving warehouse chosen: record the GRN but do not post stock.
    if ((acceptedQty > 0 || rejectedQty > 0) && !warnings.includes('No receiving warehouse selected, so no stock was posted')) {
      warnings.push('No receiving warehouse selected, so no stock was posted');
    }
    return;
  }
  if (acceptedQty > 0) {
    await postStock({ ...commonStockData, warehouse, type: 'Receipt', direction: 'in', quantity: acceptedQty });
    // Goods bought for a job are claimed for it as soon as they arrive.
    if (derivedJobId && mongoose.Types.ObjectId.isValid(derivedJobId)) {
      try {
        const job: any = await Job.findById(derivedJobId).populate('quoteId', 'client').lean();
        const reservedQty = Math.floor(acceptedQty);
        if (job && reservedQty > 0) {
          await reserveStock({
            product: product._id,
            quantity: reservedQty,
            sourceType: 'Job',
            job: job._id,
            quote: job.quoteId?._id,
            customer: job.quoteId?.client,
            warehouse,
            createdBy: employee._id,
          });
        }
      } catch (reserveError) {
        console.error('Could not reserve GRN stock for job:', reserveError);
        warnings.push(`"${description}" was added to stock but could not be reserved for the job`);
      }
    }
  }
  if (rejectedQty > 0) {
    await postStock({
      ...commonStockData,
      warehouse: quarantineWarehouse || warehouse,
      type: 'Quarantine',
      direction: 'in',
      quantity: rejectedQty,
      bucket: 'Quarantine',
      reason: grnItem.rejectionReason || grnItem.discrepancyType,
    });
  }
  if (acceptedQty > 0 || rejectedQty > 0) {
    stockNotes.push(`${product.itemCode || 'No item code'}: ${acceptedQty > 0 ? `${acceptedQty} added to stock` : ''}${acceptedQty > 0 && rejectedQty > 0 ? ', ' : ''}${rejectedQty > 0 ? `${rejectedQty} to quarantine` : ''}`);
  }
};

/** Close the LPO when every line is accepted in full, and stamp the LPO's receipt status on all its GRNs. */
const refreshLpoReceipt = async (purchaseOrderId: any, populatedPurchaseOrder: any) => {
  const allGRNs = await GRN.find({
    purchaseOrderId,
    isDeleted: { $ne: true }
  });

  const lpoItems = populatedPurchaseOrder?.items || [];
  let allItemsFullyReceived = true;

  if (lpoItems.length > 0) {
    const productCache = new Map<string, string>();
    
    for (const lpoItem of lpoItems) {
      const orderedQty = Number(lpoItem.quantity) || 0;
      if (orderedQty <= 0) {
        continue;
      }

      let totalAcceptedQty = 0;
      const lpoPartNoId = typeof lpoItem.partNo === 'object' && lpoItem.partNo?._id
        ? lpoItem.partNo._id.toString()
        : (typeof lpoItem.partNo === 'string' && mongoose.Types.ObjectId.isValid(lpoItem.partNo)
            ? lpoItem.partNo
            : null);

      for (const grn of allGRNs) {
        if (grn.items && Array.isArray(grn.items)) {
          for (const grnItem of grn.items) {
            let partNoMatch = false;
            
            if (lpoPartNoId && grnItem.partNo && typeof grnItem.partNo === 'string' && grnItem.partNo !== '-') {
              let productId = productCache.get(grnItem.partNo);
              if (!productId) {
                const product = await Product.findOne({
                  partNo: new RegExp(`^${grnItem.partNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
                  isDeleted: { $ne: true }
                });
                if (product) {
                  productId = product._id.toString();
                  productCache.set(grnItem.partNo, productId);
                }
              }
              
              if (productId && productId === lpoPartNoId) {
                partNoMatch = true;
              }
            }
            
            const descriptionMatch = lpoItem.detail && grnItem.itemDescription && 
              lpoItem.detail.trim().toLowerCase() === grnItem.itemDescription.trim().toLowerCase();
            
            const codeMatch = !!String(lpoItem.itemCode || '').trim() && !!String(grnItem.itemCode || '').trim()
              && String(lpoItem.itemCode).trim().toLowerCase() === String(grnItem.itemCode).trim().toLowerCase();

            if (partNoMatch || descriptionMatch || codeMatch) {
              if (!grn.inspectionResult || ['Passed', 'Partial'].includes(grn.inspectionResult)) {
                totalAcceptedQty += Number(grnItem.acceptedQty) || 0;
              }
            }
          }
        }
      }

      if (totalAcceptedQty < orderedQty) {
        allItemsFullyReceived = false;
        break;
      }
    }
  }

  if (allItemsFullyReceived && lpoItems.length > 0) {
    await PurchaseOrder.findByIdAndUpdate(purchaseOrderId, {
      poStatus: 'Closed'
    });

    const jobId = populatedPurchaseOrder?.purchaseId?.jobId?._id || populatedPurchaseOrder?.purchaseId?.jobId || 
                  populatedPurchaseOrder?.jobId?._id || populatedPurchaseOrder?.jobId;
    
    if (jobId && mongoose.Types.ObjectId.isValid(jobId)) {
      await checkAndUpdateJobCompletionStatus(jobId.toString());
    }
  }

  // Receipt progress belongs to the whole LPO, independently of its return workflow.
  const receivedTotal = allGRNs.reduce((sum, receipt) => sum + receipt.items.reduce((n, item) => n + Number(item.receivedQty || 0), 0), 0);
  const acceptedTotal = allGRNs.reduce((sum, receipt) => sum + receipt.items.reduce((n, item) => n + Number(item.acceptedQty || 0), 0), 0);
  const receiptStatus = receivedTotal <= 0 ? 'Not Received'
    : acceptedTotal <= 0 ? 'Fully Rejected'
    : allItemsFullyReceived && lpoItems.length > 0 ? 'Fully Received' : 'Partially Received';
  await GRN.updateMany({ purchaseOrderId, isDeleted: { $ne: true } }, { $set: { receiptStatus } });
  return { allItemsFullyReceived, lpoItems, receiptStatus };
};

export const createGRN = async (req: Request, res: Response) => {
  try {
    const {
      grnDate,
      purchaseOrderId,
      supplierInvoiceNo,
      supplierInvoiceDate,
      supplierDeliveryNoteNo,
      receivedBy,
      warehouse,
      destinationType = 'warehouse', siteName, quarantineWarehouse,
      inspectionResult = 'Passed', inspectionDate, inspectionNotes, inspectedBy,
      items
    } = req.body;

    const tokenData = req.user;
    const employee = await getEmployeeData(tokenData);

    if (!employee) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized"
      });
    }

    if (!mongoose.Types.ObjectId.isValid(purchaseOrderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Purchase Order ID"
      });
    }

    const purchaseOrder = await PurchaseOrder.findById(purchaseOrderId);
    if (!purchaseOrder) {
      return res.status(404).json({
        success: false,
        message: "Purchase order not found"
      });
    }
    if (!['Placed', 'Closed'].includes(purchaseOrder.poStatus as string)) {
      return res.status(409).json({
        success: false,
        message: "Goods can only be received against a placed LPO"
      });
    }

    if (!grnDate || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: grnDate and items are required"
      });
    }

    if (!String(supplierDeliveryNoteNo ?? '').trim()) {
      return res.status(400).json({ success: false, message: "Supplier delivery note no. is required" });
    }

    if (!warehouse || !mongoose.Types.ObjectId.isValid(warehouse)) {
      return res.status(400).json({ success: false, message: "Receiving warehouse is required" });
    }
    const receivingWarehouse: any = await Warehouse.findOne({ _id: warehouse, isDeleted: { $ne: true } }).select('_id isActive').lean();
    if (!receivingWarehouse || receivingWarehouse.isActive === false) {
      return res.status(400).json({ success: false, message: "Receiving warehouse not found or inactive" });
    }

    if (destinationType && !['warehouse', 'site'].includes(destinationType)) {
      return res.status(400).json({ success: false, message: "Invalid destination" });
    }
    if (inspectionResult && !['Pending', 'Passed', 'Partial', 'Failed'].includes(inspectionResult)) {
      return res.status(400).json({ success: false, message: "Invalid inspection result" });
    }

    for (const item of items) {
      const orderedQty = Number(item.orderedQty);
      const receivedQty = Number(item.receivedQty);
      const acceptedQty = Number(item.acceptedQty);
      const rejectedQty = Number(item.rejectedQty) || 0;

      if (!item.itemDescription || isNaN(orderedQty) || isNaN(receivedQty) || isNaN(acceptedQty) ||
          orderedQty < 0 || receivedQty < 0 || acceptedQty < 0 || rejectedQty < 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid item structure. Each item must have itemDescription, and valid numeric values for orderedQty, receivedQty, and rejectedQty"
        });
      }

      if (Math.abs((acceptedQty + rejectedQty) - receivedQty) > 0.000001) {
        return res.status(400).json({ success: false, message: `Item "${item.itemDescription}" must satisfy Accepted Qty + Rejected Qty = Received Qty` });
      }

      const quantityVariance = Number(item.quantityVariance) || 0;
      if (rejectedQty > 0 || quantityVariance !== 0) {
        item.discrepancyType = quantityVariance < 0 ? 'Shortage' : quantityVariance > 0 ? 'Excess' : 'Damaged';
        // Keep a reason the user entered; generate one only when none was given.
        item.rejectionReason = String(item.rejectionReason || '').trim() || (quantityVariance !== 0
          ? `Quantity variance: ${quantityVariance}`
          : `${rejectedQty} unit(s) rejected`);
      }

      item.rejectedQty = rejectedQty;
      item.acceptedQty = acceptedQty;
      item.quantityVariance = quantityVariance;
      item.serialNos = Array.isArray(item.serialNos)
        ? item.serialNos.map((serial: any) => String(serial).trim()).filter(Boolean)
        : String(item.serialNos || '').split(/[\n,;]+/).map((serial: string) => serial.trim()).filter(Boolean);
      if (item.trackingType === 'Batch' && acceptedQty > 0 && !item.batchNo) {
        return res.status(400).json({ success: false, message: `Item "${item.itemDescription}" requires a batch / lot number` });
      }
      if (item.trackingType === 'Serial' && acceptedQty > 0 && new Set(item.serialNos).size !== acceptedQty) {
        return res.status(400).json({ success: false, message: `Item "${item.itemDescription}" requires ${acceptedQty} unique serial number(s)` });
      }
    }

    const existingGRNs = await GRN.find({
      purchaseOrderId,
      isDeleted: { $ne: true }
    });

    // Accepted stock can't go past what is still open on the line; any extra must be booked as rejected.
    const sameLine = (a: any, b: any) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    for (const item of items) {
      const lpoLine: any = (purchaseOrder.items || []).find((line: any) => sameLine(line.detail, item.itemDescription));
      if (!lpoLine) continue;
      const alreadyAccepted = existingGRNs.reduce((sum, g: any) => sum + (g.items || [])
        .filter((gi: any) => sameLine(gi.itemDescription, item.itemDescription))
        .reduce((s: number, gi: any) => s + (Number(gi.acceptedQty) || 0), 0), 0);
      const open = Math.max(0, (Number(lpoLine.quantity) || 0) - alreadyAccepted);
      if (Number(item.acceptedQty) > open + 0.000001) {
        return res.status(400).json({
          success: false,
          message: `"${item.itemDescription}": only ${open} still open on the LPO, but ${item.acceptedQty} accepted. Book the extra as rejected (Excess) so it is returned.`
        });
      }
    }

    let derivedJobId = purchaseOrder.jobId;
    if (!derivedJobId && purchaseOrder.purchaseId) {
      const linkedPurchase = await PurchaseRequest.findById(purchaseOrder.purchaseId);
      derivedJobId = linkedPurchase?.jobId;
    }

    const grnNo = await nextGRNNo();
    const grnData: any = {
      grnNo,
      grnDate: new Date(grnDate),
      purchaseOrderId,
      warehouse,
      destinationType,
      siteName: destinationType === 'site' ? siteName : undefined,
      quarantineWarehouse: quarantineWarehouse || undefined,
      inspectionResult,
      inspectionDate: inspectionDate ? new Date(inspectionDate) : undefined,
      inspectionNotes: inspectionNotes || undefined,
      inspectedBy: inspectedBy || undefined,
      outcomeStatus: items.some((item: any) => Number(item.rejectedQty) > 0) ? 'Return Required' : 'Completed',
      invoiceStatus: items.some((item: any) => Number(item.rejectedQty) > 0) ? 'Blocked by Return' : 'Ready for Invoice',
      items,
      createdBy: employee._id
    };

    if (derivedJobId && mongoose.Types.ObjectId.isValid(derivedJobId)) {
      grnData.jobId = derivedJobId;
    }

    if (supplierInvoiceNo) {
      grnData.supplierInvoiceNo = supplierInvoiceNo;
    }
    if (supplierInvoiceDate) {
      grnData.supplierInvoiceDate = new Date(supplierInvoiceDate);
    }
    if (supplierDeliveryNoteNo) {
      grnData.supplierDeliveryNoteNo = supplierDeliveryNoteNo;
    }
    if (receivedBy) {
      grnData.receivedBy = receivedBy;
    }

    const grn = new GRN(grnData);
    await grn.save();
    
    const populatedGrn = await GRN.findById(grn._id)
      .populate('warehouse')
      .populate('jobId')
      .populate('receivedBy', '-password')
      .populate({
        path: 'purchaseOrderId',
        populate: [
          { path: 'supplierId' },
          { 
            path: 'purchaseId', 
            populate: [
              { path: 'jobId', populate: { path: 'quoteId', populate: { path: 'client' } } },
              { path: 'customerId' }
            ]
          },
          { path: 'quoteId', populate: { path: 'client' } }
        ]
      })
      .populate('createdBy', '-password');

    const warnings: string[] = [];
    const stockNotes: string[] = [];
    const populatedPurchaseOrder = populatedGrn.purchaseOrderId as any;

    const stockContext: GrnStockContext = {
      grn, grnNo, purchaseOrder, purchaseOrderId, populatedPurchaseOrder,
      warehouse, quarantineWarehouse, derivedJobId, grnDate, employee, warnings, stockNotes,
    };
    for (let i = 0; i < items.length; i++) {
      await postGrnLineStock(stockContext, items[i], i, Number(items[i].acceptedQty) || 0, Number(items[i].rejectedQty) || 0);
    }

    const { allItemsFullyReceived, lpoItems, receiptStatus } = await refreshLpoReceipt(purchaseOrderId, populatedPurchaseOrder);

    const rejectedItems = (items || []).filter((item: any) => Number(item.rejectedQty) > 0);
    const totalAccepted = items.reduce((s: number, i: any) => s + (Number(i.acceptedQty) || 0), 0);
    const totalRejected = items.reduce((s: number, i: any) => s + (Number(i.rejectedQty) || 0), 0);
    await logGrnAudit(req, grn, 'created',
      `Goods received against ${populatedPurchaseOrder?.poNo || 'LPO'}: ${totalAccepted} accepted${totalRejected ? `, ${totalRejected} rejected (return required)` : ''}`);
    if (allItemsFullyReceived && lpoItems.length > 0) {
      await logGrnAudit(req, grn, 'lpo-closed', `${populatedPurchaseOrder?.poNo || 'LPO'} fully received and closed`);
    }
    populatedGrn.set('receiptStatus', receiptStatus);

    if (rejectedItems.length > 0) {
      const socket = req.app.get('io') as Server;
      await createNotificationWithPrivileges(
        {
          type: 'GrnItemsRejected',
          referenceModel: 'GRN',
          title: 'GRN items rejected',
          message: `GRN ${grnNo} has ${rejectedItems.length} rejected item(s) from supplier ${populatedPurchaseOrder?.supplierId?.supplierName || ''}`.trim(),
          sentBy: employee._id?.toString(),
          referenceId: grn._id,
          additionalData: { grnId: grn._id.toString(), purchaseOrderId: purchaseOrderId?.toString() }
        },
        {
          privilegeKey: 'grn',
          checkFunction: (p: any) => p.grn?.viewReport && p.grn.viewReport !== 'none'
        },
        socket
      );
    }

    // Billing can now match the supplier invoice, and the job's owner sees the goods have arrived.
    await safely('GrnCreated', async () => {
      const grnJobId = populatedGrn.jobId?._id ?? populatedGrn.jobId
        ?? populatedPurchaseOrder?.purchaseId?.jobId?._id ?? populatedPurchaseOrder?.purchaseId?.jobId;
      const jobOwner = await jobOwnerOf(grnJobId);
      const billing = await billingRecipients([jobOwner]);
      await notify({
        type: 'GrnCreated',
        referenceModel: 'GRN',
        title: 'Goods received',
        message: `GRN ${grnNo} was created against ${populatedPurchaseOrder?.poNo || 'the LPO'}${populatedPurchaseOrder?.supplierId?.supplierName ? ` from ${populatedPurchaseOrder.supplierId.supplierName}` : ''}`,
        sentBy: employee._id?.toString(),
        recipients: recipientsExcluding([...await onlyViewers([jobOwner], 'grn'), ...billing], employee),
        referenceId: grn._id,
        additionalData: { grnId: grn._id.toString(), purchaseOrderId: purchaseOrderId?.toString() },
      });
    });

    const response: any = {
      success: true,
      message: "GRN created successfully",
      data: populatedGrn
    };

    if (warnings.length > 0) {
      response.warnings = warnings;
    }
    if (stockNotes.length > 0) {
      response.stockNotes = stockNotes;
    }

    return res.status(200).json(response);
  } catch (error: any) {
    console.error("Create GRN error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create/update GRN",
      error: error.message,
    });
  }
};

export const getGRNByLpoId = async (req: Request, res: Response) => {
  try {
    const { lpoId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(lpoId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Purchase Order ID"
      });
    }

    const grn = await GRN.findOne({ 
      purchaseOrderId: lpoId,
      isDeleted: { $ne: true }
    })
      .populate('warehouse')
      .populate('jobId')
      .populate('receivedBy', '-password')
      .populate({
        path: 'purchaseOrderId',
        populate: [
          { path: 'supplierId' },
          { 
            path: 'purchaseId', 
            populate: [
              { path: 'jobId', populate: { path: 'quoteId', populate: { path: 'client' } } },
              { path: 'customerId' }
            ]
          },
          { path: 'quoteId', populate: { path: 'client' } }
        ]
      })
      .populate('createdBy', '-password')
      .sort({ createdAt: -1 });

    if (!grn) {
      return res.status(404).json({
        success: false,
        message: "GRN not found for this purchase order"
      });
    }

    await attachReceiptStatuses([grn]);
    return res.status(200).json({
      success: true,
      data: grn
    });
  } catch (error: any) {
    console.error("Get GRN by LPO ID error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch GRN",
      error: error.message,
    });
  }
};

export const getAllGRNsByLpoId = async (req: Request, res: Response) => {
  try {
    const { lpoId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(lpoId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Purchase Order ID"
      });
    }

    const grns = await GRN.find({ 
      purchaseOrderId: lpoId,
      isDeleted: { $ne: true }
    })
      .populate('warehouse')
      .populate('jobId')
      .populate('receivedBy', '-password')
      .populate({
        path: 'purchaseOrderId',
        populate: [
          { path: 'supplierId' },
          { 
            path: 'purchaseId', 
            populate: [
              { path: 'jobId', populate: { path: 'quoteId', populate: { path: 'client' } } },
              { path: 'customerId' }
            ]
          },
          { path: 'quoteId', populate: { path: 'client' } }
        ]
      })
      .populate('createdBy', '-password')
      .sort({ createdAt: -1 });

    await attachReceiptStatuses(grns);
    return res.status(200).json({
      success: true,
      data: grns
    });
  } catch (error: any) {
    console.error("Get all GRNs by LPO ID error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch GRNs",
      error: error.message,
    });
  }
};

export const getGRNRejections = async (req: Request, res: Response) => {
  try {
    const { purchaseOrderId, supplierId } = req.query;

    const filter: any = { isDeleted: { $ne: true } };

    if (purchaseOrderId) {
      if (!mongoose.Types.ObjectId.isValid(purchaseOrderId as string)) {
        return res.status(400).json({
          success: false,
          message: "Invalid Purchase Order ID"
        });
      }
      filter.purchaseOrderId = purchaseOrderId;
    }

    let grnQuery = GRN.find(filter)
      .populate('warehouse')
      .populate('receivedBy', '-password')
      .populate({
        path: 'purchaseOrderId',
        populate: [{ path: 'supplierId' }]
      })
      .populate('createdBy', '-password')
      .sort({ createdAt: -1 });

    let grns = await grnQuery;

    if (supplierId) {
      if (!mongoose.Types.ObjectId.isValid(supplierId as string)) {
        return res.status(400).json({
          success: false,
          message: "Invalid Supplier ID"
        });
      }
      grns = grns.filter((grn: any) => {
        const po = grn.purchaseOrderId as any;
        const grnSupplierId = po?.supplierId?._id || po?.supplierId;
        return grnSupplierId && grnSupplierId.toString() === supplierId;
      });
    }

    const grnIds = grns.map((grn: any) => grn._id);
    const existingHolds = await StockHold.find({ grnId: { $in: grnIds }, isDeleted: { $ne: true } });
    const initiatedByGrnAndItem = new Map<string, number>();
    existingHolds.forEach((r: any) => {
      const key = `${r.grnId.toString()}_${r.itemId}`;
      initiatedByGrnAndItem.set(key, (initiatedByGrnAndItem.get(key) || 0) + (r.rejectedQty || 0));
    });

    const rejections = grns
      .map((grn: any) => {
        const rejectedItems = (grn.items || [])
          .map((item: any, itemIndex: number) => ({ ...(item.toObject ? item.toObject() : item), itemIndex }))
          .map((item: any) => {
            const alreadyInitiated = initiatedByGrnAndItem.get(`${grn._id.toString()}_${item.itemIndex}`) || 0;
            return { ...item, rejectedQty: Number(item.rejectedQty || 0) - alreadyInitiated };
          })
          .filter((item: any) => Number(item.rejectedQty) > 0);
        if (rejectedItems.length === 0) {
          return null;
        }
        return {
          grnId: grn._id,
          grnNo: grn.grnNo,
          grnDate: grn.grnDate,
          purchaseOrderId: grn.purchaseOrderId,
          warehouse: grn.warehouse,
          receivedBy: grn.receivedBy,
          createdBy: grn.createdBy,
          items: rejectedItems
        };
      })
      .filter((entry: any) => entry !== null);

    return res.status(200).json({
      success: true,
      data: rejections
    });
  } catch (error: any) {
    console.error("Get GRN rejections error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch GRN rejections",
      error: error.message,
    });
  }
};

export const getGRNById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid GRN ID"
      });
    }

    const grn = await GRN.findById(id)
      .populate('warehouse')
      .populate('jobId')
      .populate('receivedBy', '-password')
      .populate({
        path: 'purchaseOrderId',
        populate: [
          { path: 'supplierId' },
          { 
            path: 'purchaseId', 
            populate: [
              { path: 'jobId', populate: { path: 'quoteId', populate: { path: 'client' } } },
              { path: 'customerId' }
            ]
          },
          { path: 'quoteId', populate: { path: 'client' } }
        ]
      })
      .populate('createdBy', '-password')
      .populate('inspectedBy', 'firstName lastName')
      .populate('returnResolvedBy', 'firstName lastName')
      .populate('quarantineWarehouse', 'wareHouseName');

    if (!grn || grn.isDeleted) {
      return res.status(404).json({
        success: false,
        message: "GRN not found"
      });
    }

    await attachReceiptStatuses([grn]);
    return res.status(200).json({
      success: true,
      data: grn
    });
  } catch (error: any) {
    console.error("Get GRN by ID error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch GRN",
      error: error.message,
    });
  }
};

/** Placed LPOs still waiting on goods, soonest expected first: the GRN Arriving tab. */
export const getArrivingPurchaseOrders = async (req: Request, res: Response) => {
  try {
    const pageNumber = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.max(1, Number(req.query.row) || 15);
    const search = String(req.query.search || '').trim();
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stage = String(req.query.stage || '');
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const result = await PurchaseOrder.aggregate([
      { $match: { poStatus: 'Placed' } },
      { $lookup: { from: "grns", let: { po: "$_id" }, pipeline: [{ $match: { $expr: { $eq: ["$purchaseOrderId", "$$po"] }, isDeleted: { $ne: true } } }, { $project: { items: 1 } }], as: "grns" } },
      {
        $addFields: {
          orderedQty: { $sum: "$items.quantity" },
          receivedQty: { $sum: { $map: { input: "$grns", as: "g", in: { $sum: "$$g.items.receivedQty" } } } },
          // Rejected goods still owe a replacement, so the LPO stays here until everything ordered is accepted.
          acceptedQty: { $sum: { $map: { input: "$grns", as: "g", in: { $sum: "$$g.items.acceptedQty" } } } },
          grnCount: { $size: "$grns" },
        }
      },
      // Arriving: every LPO with nothing received yet, soonest expected first (sorted below).
      // Once any goods are received (even partly) it leaves this list and is tracked in the other tabs.
      { $match: { receivedQty: 0 } },
      // Missed (Not arrived tab): same, and the expected date has passed.
      ...(stage === 'missed' ? [{ $match: { expectedDeliveryDate: { $lt: startOfToday } } }] : []),
      { $lookup: { from: "suppliers", localField: "supplierId", foreignField: "_id", as: "supplierId", pipeline: [{ $project: { supplierName: 1 } }] } },
      { $unwind: { path: "$supplierId", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "purchases", localField: "purchaseId", foreignField: "_id", as: "purchaseId", pipeline: [{ $project: { purchaseNo: 1, jobId: 1, "items.itemDetails.detail": 1, "items.itemDetails.partNo": 1, "items.itemDetails.productId": 1, "items.itemDetails.unitCost": 1, "items.itemDetails.dealUnitCost": 1 } }] } },
      { $unwind: { path: "$purchaseId", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "jobs", localField: "jobId", foreignField: "_id", as: "jobId", pipeline: [{ $project: { jobId: 1 } }] } },
      { $unwind: { path: "$jobId", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "employees", localField: "placedBy", foreignField: "_id", as: "placedBy", pipeline: [{ $project: { firstName: 1, lastName: 1 } }] } },
      { $unwind: { path: "$placedBy", preserveNullAndEmptyArrays: true } },
      ...(search ? [{
        $match: {
          $or: [
            { poNo: { $regex: escaped, $options: "i" } },
            { "purchaseId.purchaseNo": { $regex: escaped, $options: "i" } },
            { "supplierId.supplierName": { $regex: escaped, $options: "i" } },
            { "jobId.jobId": { $regex: escaped, $options: "i" } },
          ]
        }
      }] : []),
      { $project: { grns: 0, approvalStatus: 0, approvedHistory: 0, rejectedHistory: 0, termsAndCondition: 0 } },
      // No date yet (placed before the date was asked for) sorts last.
      { $addFields: { sortDate: { $ifNull: ["$expectedDeliveryDate", new Date(8640000000000000)] } } },
      { $sort: { sortDate: 1, placedAt: 1 } },
      { $facet: { data: [{ $skip: (pageNumber - 1) * pageSize }, { $limit: pageSize }], totalCount: [{ $count: "count" }] } },
    ]);

    const total = result[0]?.totalCount[0]?.count || 0;
    return res.status(200).json({
      success: true,
      data: result[0]?.data || [],
      pagination: { total, page: pageNumber, pageSize, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error: any) {
    console.error("Get arriving purchase orders error:", error);
    return res.status(500).json({ success: false, message: "Failed to load arriving LPOs", error: error.message });
  }
};

/** GRN grid column key -> field after the list pipeline's lookups. */
const GRN_GRID_FIELDS: GridFieldMap = {
  grnDate: { path: 'grnDate', type: 'date' },
  grnNo: { path: 'grnNo' },
  jobId: { path: 'jobId.jobId' },
  customer: { path: 'customer.companyName' },
  poNo: { path: 'purchaseOrderId.poNo' },
  supplier: { path: 'purchaseOrderId.supplierId.supplierName' },
  warehouse: { path: 'warehouse.wareHouseName' },
  outcomeStatus: { path: '_displayStatus' },
  createdBy: { path: '_createdByName' },
};

export const getAllGRNs = async (req: Request, res: Response) => {
  try {
    const { page = 1, row = 10, search = "", status = "", sortKey, sortDir, filters } = req.query;
    // Column filters from the grid, sent as JSON ("is" / "is not" picks, date "on" days or ranges).
    let gridFilterList: unknown = null;
    try { gridFilterList = filters ? JSON.parse(String(filters)) : null; } catch { gridFilterList = null; }
    const gridMatch = buildGridFilterMatch(gridFilterList, GRN_GRID_FIELDS);
    const sortFields: Record<string, string> = {
      grnDate: "grnDate", grnNo: "grnNo", jobId: "jobId.jobId", customer: "customer.companyName",
      poNo: "purchaseOrderId.poNo", supplier: "purchaseOrderId.supplierId.supplierName",
      warehouse: "warehouse.wareHouseName", outcomeStatus: "outcomeStatus", files: "fileCount",
    };
    const sortField = sortFields[String(sortKey ?? "")];
    const sortStage = sortField ? { [sortField]: sortDir === "desc" ? -1 : 1, _id: -1 } : { createdAt: -1 };
    const pageNumber = Number(page);
    const pageSize = Number(row);
    const skip = (pageNumber - 1) * pageSize;
    const statusAliases: Record<string, string> = {
      'Not Received': 'pending', 'Partially Received': 'partial',
      'Fully Received': 'arrived', 'Fully Rejected': 'rejected'
    };
    const receiptStatus = statusAliases[String(status)] || String(status);

    const scope = await listScopeFilter(req, (p) => p.grn?.viewReport);
    const pipeline: any[] = [
      { $match: { isDeleted: { $ne: true }, ...scope } },
      {
        $lookup: {
          from: "purchaseorders",
          localField: "purchaseOrderId",
          foreignField: "_id",
          as: "purchaseOrderId"
        }
      },
      { $unwind: { path: "$purchaseOrderId", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "suppliers",
          localField: "purchaseOrderId.supplierId",
          foreignField: "_id",
          as: "purchaseOrderId.supplierId"
        }
      },
      { $unwind: { path: "$purchaseOrderId.supplierId", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "purchases",
          localField: "purchaseOrderId.purchaseId",
          foreignField: "_id",
          as: "purchaseOrderId.purchaseId"
        }
      },
      { $unwind: { path: "$purchaseOrderId.purchaseId", preserveNullAndEmptyArrays: true } },
      // Older GRNs have no jobId of their own; fall back to the LPO's, then its purchase request's.
      { $addFields: { jobId: { $ifNull: ["$jobId", "$purchaseOrderId.jobId", "$purchaseOrderId.purchaseId.jobId"] } } },
      {
        $lookup: {
          from: "jobs",
          localField: "jobId",
          foreignField: "_id",
          as: "jobId"
        }
      },
      { $unwind: { path: "$jobId", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "quotations",
          localField: "jobId.quoteId",
          foreignField: "_id",
          pipeline: [{ $project: { client: 1 } }],
          as: "jobQuote"
        }
      },
      { $unwind: { path: "$jobQuote", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "customers",
          localField: "jobQuote.client",
          foreignField: "_id",
          pipeline: [{ $project: { companyName: 1 } }],
          as: "customer"
        }
      },
      { $unwind: { path: "$customer", preserveNullAndEmptyArrays: true } },
      { $unset: "jobQuote" },
      {
        $lookup: {
          from: "warehouses",
          localField: "warehouse",
          foreignField: "_id",
          as: "warehouse"
        }
      },
      { $unwind: { path: "$warehouse", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "employees",
          localField: "createdBy",
          foreignField: "_id",
          as: "createdBy",
          pipeline: [{ $project: { password: 0 } }]
        }
      },
      { $unwind: { path: "$createdBy", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "employees",
          localField: "receivedBy",
          foreignField: "_id",
          as: "receivedBy",
          pipeline: [{ $project: { password: 0 } }]
        }
      },
      { $unwind: { path: "$receivedBy", preserveNullAndEmptyArrays: true } },
      ...(search ? [{
        $match: {
          $or: [
            { "grnNo": { $regex: search, $options: "i" } },
            { "purchaseOrderId.poNo": { $regex: search, $options: "i" } },
            { "purchaseOrderId.purchaseId.purchaseNo": { $regex: search, $options: "i" } },
            { "purchaseOrderId.supplierId.supplierName": { $regex: search, $options: "i" } },
            { "jobId.jobId": { $regex: search, $options: "i" } }
          ]
        }
      }] : []),
      {
        $lookup: {
          from: 'grns',
          let: { po: '$purchaseOrderId._id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$purchaseOrderId', '$$po'] }, isDeleted: { $ne: true } } },
            { $group: { _id: null, received: { $sum: { $sum: '$items.receivedQty' } }, accepted: { $sum: { $sum: '$items.acceptedQty' } } } }
          ],
          as: 'receiptTotals'
        }
      },
      {
        $addFields: {
          receiptStage: {
            $let: {
              vars: {
                received: { $ifNull: [{ $arrayElemAt: ['$receiptTotals.received', 0] }, 0] },
                accepted: { $ifNull: [{ $arrayElemAt: ['$receiptTotals.accepted', 0] }, 0] }
              },
              in: {
                $switch: {
                  branches: [
                    { case: { $lte: ["$$received", 0] }, then: "pending" },
                    { case: { $lte: ["$$accepted", 0] }, then: "rejected" },
                    // Judged on the whole LPO: a split delivery is fully received once the LPO closes.
                    { case: { $ne: ["$purchaseOrderId.poStatus", "Closed"] }, then: "partial" }
                  ],
                  default: "arrived"
                }
              }
            }
          }
        }
      },
      ...(["pending", "partial", "arrived", "rejected"].includes(receiptStatus)
        ? [{ $match: { receiptStage: receiptStatus } }]
        : []),
      ...(receiptStatus === "returns"
        ? [{
            $match: {
              // Resolved GRNs live in their own tab.
              outcomeStatus: { $ne: "Resolved" },
              $or: [
                { outcomeStatus: { $in: ["Return Required", "Return in Progress"] } },
                {
                  $expr: {
                    $gt: [
                      { $sum: { $map: { input: { $ifNull: ["$items", []] }, as: "item", in: { $ifNull: ["$$item.rejectedQty", 0] } } } },
                      0
                    ]
                  }
                }
              ]
            }
          }]
        : []),
      ...(receiptStatus === "resolved" ? [{ $match: { outcomeStatus: "Resolved" } }] : []),
      { $unset: 'receiptTotals' },
      ...(gridMatch ? [
        {
          $addFields: {
            _createdByName: { $trim: { input: { $concat: [{ $ifNull: ['$createdBy.firstName', ''] }, ' ', { $ifNull: ['$createdBy.lastName', ''] }] } } },
            // Same label the Status column shows.
            _displayStatus: {
              $ifNull: ['$outcomeStatus', {
                $cond: [{ $gt: [{ $sum: { $map: { input: { $ifNull: ['$items', []] }, as: 'i', in: { $ifNull: ['$$i.rejectedQty', 0] } } } }, 0] }, 'Return Required', 'Completed']
              }]
            },
          }
        },
        { $match: gridMatch },
        { $project: { _createdByName: 0, _displayStatus: 0 } },
      ] : []),
      ...(sortField === "fileCount"
        ? [{
            $addFields: {
              // Same files the row's Documents panel lists: GRN invoices + delivery notes + LPO documents.
              fileCount: {
                $add: [
                  { $size: { $filter: { input: { $ifNull: ["$supplierInvoices", []] }, as: "f", cond: { $gt: ["$$f.fileName", null] } } } },
                  { $size: { $filter: { input: { $ifNull: ["$supplierDeliveryNotes", []] }, as: "f", cond: { $gt: ["$$f.fileName", null] } } } },
                  { $size: { $ifNull: ["$purchaseOrderId.documents", []] } }
                ]
              }
            }
          }]
        : []),
      { $sort: sortStage },
      {
        $facet: {
          data: [
            { $skip: skip },
            { $limit: pageSize }
          ],
          totalCount: [
            { $count: "count" }
          ]
        }
      }
    ];

    const result = await GRN.aggregate(pipeline);
    const grns = result[0].data;
    await attachReceiptStatuses(grns);
    const totalItems = result[0].totalCount[0]?.count || 0;

    return res.status(200).json({
      success: true,
      data: grns,
      pagination: {
        total: totalItems,
        page: pageNumber,
        pageSize: pageSize,
        totalPages: Math.ceil(totalItems / pageSize)
      }
    });
  } catch (error: any) {
    console.error("Get all GRNs error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch GRNs",
      error: error.message,
    });
  }
};

// Stock was already posted from the quantities, warehouse and batch/serial numbers at create time, so an edit
// only touches the paperwork and inspection fields plus the per-line notes; those other fields are ignored here.
export const updateGRN = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid GRN ID" });
    }

    const grn: any = await GRN.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!grn) {
      return res.status(404).json({ success: false, message: "GRN not found" });
    }

    const {
      grnDate, supplierInvoiceNo, supplierInvoiceDate, supplierDeliveryNoteNo, receivedBy,
      siteName, quarantineWarehouse, inspectionResult, inspectionDate, inspectionNotes, inspectedBy, items
    } = req.body;

    if (!grnDate || !String(supplierDeliveryNoteNo ?? '').trim()) {
      return res.status(400).json({ success: false, message: "GRN date and supplier delivery note no. are required" });
    }
    if (inspectionResult && !['Pending', 'Passed', 'Partial', 'Failed'].includes(inspectionResult)) {
      return res.status(400).json({ success: false, message: "Invalid inspection result" });
    }

    const day = (d: any) => d ? new Date(d).toISOString().slice(0, 10) : '';
    const diffs: { label: string; from?: string; to?: string }[] = [];
    const track = (label: string, from: any, to: any) => {
      if (String(from ?? '') !== String(to ?? '')) diffs.push({ label, from: String(from ?? '') || '—', to: String(to ?? '') || '—' });
    };
    track('GRN date', day(grn.grnDate), day(grnDate));
    track('Supplier delivery note no.', grn.supplierDeliveryNoteNo, supplierDeliveryNoteNo);
    track('Supplier invoice no.', grn.supplierInvoiceNo, supplierInvoiceNo);
    track('Supplier invoice date', day(grn.supplierInvoiceDate), day(supplierInvoiceDate));
    if (inspectionResult) track('Inspection result', grn.inspectionResult, inspectionResult);

    grn.grnDate = new Date(grnDate);
    grn.supplierInvoiceNo = supplierInvoiceNo || undefined;
    grn.supplierInvoiceDate = supplierInvoiceDate ? new Date(supplierInvoiceDate) : undefined;
    grn.supplierDeliveryNoteNo = supplierDeliveryNoteNo;
    if (receivedBy) grn.receivedBy = receivedBy;
    if (grn.destinationType === 'site') grn.siteName = siteName;
    grn.quarantineWarehouse = quarantineWarehouse || undefined;
    if (inspectionResult) grn.inspectionResult = inspectionResult;
    grn.inspectionDate = inspectionDate ? new Date(inspectionDate) : undefined;
    grn.inspectionNotes = inspectionNotes || undefined;
    grn.inspectedBy = inspectedBy || undefined;

    if (Array.isArray(items)) {
      for (let i = 0; i < grn.items.length; i++) {
        const line = grn.items[i];
        const incoming = items[i];
        if (!incoming) continue;
        const hasDiscrepancy = (Number(line.rejectedQty) || 0) > 0 || (Number(line.quantityVariance) || 0) !== 0;
        line.discrepancyType = hasDiscrepancy ? (incoming.discrepancyType || line.discrepancyType) : undefined;
        line.rejectionReason = hasDiscrepancy ? (incoming.rejectionReason || line.rejectionReason) : undefined;
        line.expiryDate = incoming.expiryDate ? new Date(incoming.expiryDate) : undefined;
        line.remarks = incoming.remarks || undefined;
        if (incoming.uom) line.uom = incoming.uom;
      }
    }

    // Receiving more on this GRN: each line's receivedQty is the extra quantity that arrived now, and
    // rejectedQty is the line's new rejected total (it can only grow). Only the difference is posted to stock.
    const additions: { index: number; accepted: number; rejected: number }[] = [];
    if (Array.isArray(items)) {
      const sameLine = (a: any, b: any) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
      const purchaseOrder: any = await PurchaseOrder.findById(grn.purchaseOrderId);
      const otherGRNs = purchaseOrder ? await GRN.find({ purchaseOrderId: purchaseOrder._id, isDeleted: { $ne: true } }) : [];
      for (let i = 0; i < grn.items.length; i++) {
        const line = grn.items[i];
        const incoming = items[i];
        if (!incoming || incoming.receivedQty === undefined) continue;
        const added = Number(incoming.receivedQty) || 0;
        const prevRejected = Number(line.rejectedQty) || 0;
        const newRejected = incoming.rejectedQty === undefined ? prevRejected : Number(incoming.rejectedQty);
        const addedRejected = newRejected - prevRejected;
        if (isNaN(added) || isNaN(newRejected) || added < 0) {
          return res.status(400).json({ success: false, message: `"${line.itemDescription}": invalid quantity` });
        }
        if (addedRejected < 0) {
          return res.status(400).json({ success: false, message: `"${line.itemDescription}": rejected qty can't go below the ${prevRejected} already rejected` });
        }
        if (addedRejected > added + 0.000001) {
          return res.status(400).json({ success: false, message: `"${line.itemDescription}": only ${added} newly received, so at most ${added} more can be rejected` });
        }
        if (added <= 0) continue;
        const addedAccepted = added - addedRejected;
        if (addedAccepted > 0 && line.trackingType === 'Serial') {
          return res.status(400).json({ success: false, message: `"${line.itemDescription}" is serial-tracked: receive the extra units on a new GRN so their serial numbers are captured` });
        }
        if (addedAccepted > 0 && line.trackingType === 'Batch' && !line.batchNo) {
          return res.status(400).json({ success: false, message: `"${line.itemDescription}" requires a batch / lot number` });
        }
        const lpoLine: any = (purchaseOrder?.items || []).find((l: any) => sameLine(l.detail, line.itemDescription));
        if (lpoLine) {
          const alreadyAccepted = otherGRNs.reduce((sum, g: any) => sum + (g.items || [])
            .filter((gi: any) => sameLine(gi.itemDescription, line.itemDescription))
            .reduce((n: number, gi: any) => n + (Number(gi.acceptedQty) || 0), 0), 0);
          const open = Math.max(0, (Number(lpoLine.quantity) || 0) - alreadyAccepted);
          if (addedAccepted > open + 0.000001) {
            return res.status(400).json({
              success: false,
              message: `"${line.itemDescription}": only ${open} still open on the LPO, but ${addedAccepted} more accepted. Book the extra as rejected so it is returned.`
            });
          }
        }
        line.receivedQty = (Number(line.receivedQty) || 0) + added;
        line.acceptedQty = (Number(line.acceptedQty) || 0) + addedAccepted;
        line.rejectedQty = newRejected;
        if (newRejected > 0) {
          line.discrepancyType = line.discrepancyType || incoming.discrepancyType || 'Damaged';
          line.rejectionReason = String(incoming.rejectionReason || line.rejectionReason || '').trim() || `${newRejected} unit(s) rejected`;
        }
        additions.push({ index: i, accepted: addedAccepted, rejected: addedRejected });
      }
      if (additions.length) {
        // Newly rejected units open (or reopen) the return; otherwise the return workflow is left as it is.
        if (additions.some((a) => a.rejected > 0)) {
          grn.outcomeStatus = 'Return Required';
          grn.invoiceStatus = 'Blocked by Return';
        }
      }
    }

    await grn.save();
    if (diffs.length) await logGrnAudit(req, grn, 'updated', 'GRN details edited', diffs);

    const warnings: string[] = [];
    const stockNotes: string[] = [];
    if (additions.length) {
      const employee = await getEmployeeData(req.user);
      const purchaseOrder: any = await PurchaseOrder.findById(grn.purchaseOrderId);
      const populatedPurchaseOrder: any = await PurchaseOrder.findById(grn.purchaseOrderId)
        .populate('supplierId').populate({ path: 'purchaseId', populate: { path: 'jobId' } });
      const stockContext: GrnStockContext = {
        grn, grnNo: grn.grnNo, purchaseOrder, purchaseOrderId: grn.purchaseOrderId, populatedPurchaseOrder,
        warehouse: grn.warehouse, quarantineWarehouse: grn.quarantineWarehouse, derivedJobId: grn.jobId,
        grnDate: new Date(), employee, warnings, stockNotes,
      };
      for (const add of additions) {
        await postGrnLineStock(stockContext, grn.items[add.index], add.index, add.accepted, add.rejected);
      }
      const { allItemsFullyReceived, lpoItems } = await refreshLpoReceipt(grn.purchaseOrderId, populatedPurchaseOrder);
      const totalAccepted = additions.reduce((n, a) => n + a.accepted, 0);
      const totalRejected = additions.reduce((n, a) => n + a.rejected, 0);
      await logGrnAudit(req, grn, 'received-more',
        `More goods received on this GRN: ${totalAccepted} accepted${totalRejected ? `, ${totalRejected} rejected (return required)` : ''}`);
      if (allItemsFullyReceived && lpoItems.length > 0) {
        await logGrnAudit(req, grn, 'lpo-closed', `${populatedPurchaseOrder?.poNo || 'LPO'} fully received and closed`);
      }
    }
    return res.status(200).json({
      success: true, message: "GRN updated", data: grn,
      ...(warnings.length ? { warnings } : {}), ...(stockNotes.length ? { stockNotes } : {}),
    });
  } catch (error: any) {
    console.error("Update GRN error:", error);
    return res.status(500).json({ success: false, message: "Failed to update GRN", error: error.message });
  }
};

export const updateGRNSupplierInvoices = async (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const invoiceFiles = req.files;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid GRN ID"
      });
    }

    let supplierInvoices = [];

    if (invoiceFiles && invoiceFiles.length > 0) {
      supplierInvoices = await Promise.all(invoiceFiles.map(async (file: any) => {
        await uploadFileToAws(file.filename, file.path);
        return { fileName: file.filename, originalname: file.originalname };
      }));
    }

    if (req.body.existingFiles) {
      let existingFiles = [];
      try {
        existingFiles = typeof req.body.existingFiles === 'string'
          ? JSON.parse(req.body.existingFiles)
          : req.body.existingFiles;
        supplierInvoices = [...supplierInvoices, ...existingFiles];
      } catch (error) {
        console.error("Error parsing existingFiles:", error);
      }
    }

    const updatedGrn = await GRN.findByIdAndUpdate(
      id,
      {
        $set: {
          supplierInvoices: supplierInvoices
        }
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!updatedGrn) {
      return res.status(404).json({
        success: false,
        message: "GRN not found",
      });
    }

    await logGrnAudit(req, updatedGrn, 'invoice-files', `Supplier invoice files updated (${supplierInvoices.length} file${supplierInvoices.length === 1 ? '' : 's'})`);
    return res.status(200).json({
      success: true,
      message: "Supplier invoices updated successfully",
      data: updatedGrn,
    });
  } catch (error: any) {
    console.error("Update GRN supplier invoices error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update supplier invoices",
      error: error.message,
    });
  }
};

export const updateGRNSupplierDeliveryNotes = async (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const deliveryNoteFiles = req.files;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid GRN ID"
      });
    }

    let supplierDeliveryNotes = [];

    if (deliveryNoteFiles && deliveryNoteFiles.length > 0) {
      supplierDeliveryNotes = await Promise.all(deliveryNoteFiles.map(async (file: any) => {
        await uploadFileToAws(file.filename, file.path);
        return { fileName: file.filename, originalname: file.originalname };
      }));
    }

    if (req.body.existingFiles) {
      let existingFiles = [];
      try {
        existingFiles = typeof req.body.existingFiles === 'string'
          ? JSON.parse(req.body.existingFiles)
          : req.body.existingFiles;
        supplierDeliveryNotes = [...supplierDeliveryNotes, ...existingFiles];
      } catch (error) {
        console.error("Error parsing existingFiles:", error);
      }
    }

    const updatedGrn = await GRN.findByIdAndUpdate(
      id,
      {
        $set: {
          supplierDeliveryNotes: supplierDeliveryNotes
        }
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!updatedGrn) {
      return res.status(404).json({
        success: false,
        message: "GRN not found",
      });
    }

    await logGrnAudit(req, updatedGrn, 'delivery-note-files', `Supplier delivery note files updated (${supplierDeliveryNotes.length} file${supplierDeliveryNotes.length === 1 ? '' : 's'})`);
    return res.status(200).json({
      success: true,
      message: "Supplier delivery notes updated successfully",
      data: updatedGrn,
    });
  } catch (error: any) {
    console.error("Update GRN supplier delivery notes error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update supplier delivery notes",
      error: error.message,
    });
  }
};


/** Superadmin only: removes one supplier invoice / delivery note file from a GRN and from storage. */
export const deleteGRNDocument = async (req: any, res: Response) => {
  try {
    if (!/^superadmin$/i.test(req.employee?.category?.role ?? "")) {
      return res.status(403).json({ success: false, message: "Only super admins can delete documents" });
    }
    const { id, fileName } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid GRN ID" });
    }
    const grn: any = await GRN.findById(id);
    if (!grn) return res.status(404).json({ success: false, message: "GRN not found" });

    const file = [...(grn.supplierInvoices || []), ...(grn.supplierDeliveryNotes || [])].find((f: any) => f?.fileName === fileName);
    if (!file) return res.status(404).json({ success: false, message: "Document not found on this GRN" });

    grn.supplierInvoices = (grn.supplierInvoices || []).filter((f: any) => f?.fileName !== fileName);
    grn.supplierDeliveryNotes = (grn.supplierDeliveryNotes || []).filter((f: any) => f?.fileName !== fileName);
    await grn.save();

    try { await deleteFileFromAws(fileName); } catch (e) { console.error("Error deleting GRN file from storage:", e); }
    logGrnAudit(req, grn, "update", `Deleted document ${file.originalname || fileName}`);

    return res.status(200).json({ success: true, data: grn });
  } catch (error: any) {
    console.error("Error deleting GRN document:", error);
    return res.status(500).json({ success: false, message: error.message || "Failed to delete document" });
  }
};
