import { Request, Response, NextFunction } from "express";
import { nextTick } from "process";
import Enquiry from "../models/enquiry.model";
import fs from "fs";
import path from "path";
import { File } from "../interface/enquiry.interface";
import {
    deleteFileFromAws,
    isFileAvailableInAwsBucket,
    getFileUrlFromAws,
    resolveContentType,
} from "../common/aws-connect";
import fetch from "node-fetch";
const { ObjectId } = require("mongodb");

export const DownloadFile = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        const fileName = req.query.file as string;

        if (!fileName) {
            return res.status(400).json({ message: "File name is required" });
        }

        const url = await getFileUrlFromAws(fileName);

        // If S3 helper could not generate a signed URL, return 404 instead of
        // passing an invalid/relative URL to node-fetch
        if (!url || url === "error") {
            return res.status(404).json({ message: "File not found" });
        }

        const response = await fetch(url);

        if (!response || !response.ok || !response.body) {
            return res.status(404).json({ message: "File not found" });
        }

        res.setHeader("Content-Type", resolveContentType(fileName, response.headers.get("content-type")));
        res.setHeader(
            "Content-Disposition",
            contentDisposition("attachment", fileName)
        );
        // Stream the file from S3 to the client
        response.body.pipe(res);
    } catch (error) {
        console.error("An error occurred while processing the request:", error);
        next(error);
    }
};

// Header values must be Latin-1, so non-ASCII names (e.g. Arabic) crash setHeader.
// Send an ASCII fallback plus the RFC 5987 UTF-8 form that browsers prefer.
function contentDisposition(type: "inline" | "attachment", name: string): string {
    const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
    const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export const fetchFile = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        const filename = req.params.filename;

        if (!filename) {
            return res.status(400).json({ message: "File name is required" });
        }

        const url = await getFileUrlFromAws(filename);

        if (!url || url === "error") {
            return res.status(404).json({ message: "File not found" });
        }

        const response = await fetch(url);

        if (!response || !response.ok || !response.body) {
            return res.status(404).json({ message: "File not found" });
        }

        // Older uploads were stored without a MIME type (S3 serves them as octet-stream),
        // which makes the browser show a PDF as raw text, so derive it from the extension.
        res.setHeader("Content-Type", resolveContentType(filename, response.headers.get("content-type")));
        res.setHeader(
            "Content-Disposition",
            contentDisposition("inline", filename)
        );
        response.body.pipe(res);
    } catch (error) {
        console.error("An error occurred while processing the request:", error);
        next(error);
    }
};


export const deleteFile = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const fileName = req.query.file as string;
        const enquiryId = req.query.enquiryId;

        const fileExists = await isFileAvailableInAwsBucket(fileName);

        if (fileExists) {
            await deleteFileFromAws(fileName);
            const deleteFile = await Enquiry.updateOne(
                { "_id": new ObjectId(enquiryId) },
                { $pull: { "assignedFiles": { "filename": fileName } } }
            );
            if (deleteFile.modifiedCount) {
                res.status(200).json('File Deleted')
            }
        } else {
            await Enquiry.updateOne(
                { "_id": new ObjectId(enquiryId) },
                { $pull: { "assignedFiles": { "filename": fileName } } }
            );
        }
    } catch (error) {
        console.log(error)
next(error);
    }
}

export const clearAllPresaleFiles = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const enquiryId = req.query.enquiryId;
        const presaleFiles = await Enquiry.findById(enquiryId);
        for (const file of presaleFiles.assignedFiles as any[]) {
            const fileExists = await isFileAvailableInAwsBucket(file.filename);
            if (fileExists) {
                await deleteFileFromAws(file.filename);
            }
        }

        const deleteFile = await Enquiry.updateOne(
            { "_id": new ObjectId(enquiryId) },
            { $set: { "assignedFiles": [] } }
        );

        if (deleteFile.modifiedCount) {
            res.status(200).json('All Files Deleted');
        } else {
            res.status(404).send('Something went Wrong');
        }
    } catch (error) {
        console.log(error)
next(error);
    }
}
