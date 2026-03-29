let mongoose = require("mongoose");
let reservationModel = require("../schemas/reservations");
let cartModel = require("../schemas/carts");
let productModel = require("../schemas/products");
let inventoryModel = require("../schemas/inventories");

const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeItemsInput(body) {
    if (Array.isArray(body)) return body;
    if (body && Array.isArray(body.items)) return body.items;
    return null;
}

function mergeItemsByProduct(items) {
    const map = new Map();
    for (const row of items) {
        const pid = row.product != null ? String(row.product) : "";
        const qty = Number(row.quantity);
        if (!pid || !Number.isFinite(qty) || qty < 1) continue;
        map.set(pid, (map.get(pid) || 0) + qty);
    }
    return Array.from(map.entries()).map(([product, quantity]) => ({
        product,
        quantity,
    }));
}

module.exports = {
    getAllByUser: async function (userId) {
        return reservationModel
            .find({ user: userId })
            .populate("items.product")
            .sort({ _id: -1 })
            .lean();
    },

    getOneByUser: async function (userId, reservationId) {
        return reservationModel
            .findOne({ _id: reservationId, user: userId })
            .populate("items.product")
            .lean();
    },

    createReservationFromItems: async function (userId, mergedItems, session) {
        if (!mergedItems.length) {
            throw new Error("danh sach san pham trong");
        }

        const productIds = mergedItems.map((i) => i.product);
        const products = await productModel
            .find({
                _id: { $in: productIds },
                isDeleted: false,
            })
            .session(session)
            .lean();

        if (products.length !== productIds.length) {
            throw new Error("co san pham khong ton tai hoac da bi xoa");
        }

        const productById = new Map(products.map((p) => [String(p._id), p]));

        for (const line of mergedItems) {
            const inv = await inventoryModel
                .findOne({ product: line.product })
                .session(session);
            if (!inv) {
                throw new Error("khong tim thay ton kho cho san pham");
            }
            const available = inv.stock - inv.reserved;
            if (available < line.quantity) {
                throw new Error("khong du hang de dat cho");
            }
        }

        let amount = 0;
        const reservationItems = [];
        for (const line of mergedItems) {
            const p = productById.get(String(line.product));
            const subtotal = p.price * line.quantity;
            amount += subtotal;
            reservationItems.push({
                product: line.product,
                quantity: line.quantity,
                title: p.title,
                price: p.price,
                subtotal,
            });
        }

        for (const line of mergedItems) {
            await inventoryModel.findOneAndUpdate(
                { product: line.product },
                { $inc: { reserved: line.quantity } },
                { session }
            );
        }

        const expiredIn = new Date(Date.now() + RESERVATION_TTL_MS);
        const docs = await reservationModel.create(
            [
                {
                    user: userId,
                    items: reservationItems,
                    amount,
                    status: "actived",
                    expiredIn,
                },
            ],
            { session }
        );
        return docs[0];
    },

    reserveItemsInTransaction: async function (userId, body) {
        const raw = normalizeItemsInput(body);
        if (!raw) {
            throw new Error("body can co items: [{ product, quantity }, ...]");
        }
        const merged = mergeItemsByProduct(raw);
        if (!merged.length) {
            throw new Error("danh sach san pham khong hop le");
        }

        const session = await mongoose.startSession();
        session.startTransaction();
        try {
            const reservation = await module.exports.createReservationFromItems(
                userId,
                merged,
                session
            );
            await session.commitTransaction();
            return reservation;
        } catch (e) {
            await session.abortTransaction();
            throw e;
        } finally {
            session.endSession();
        }
    },

    reserveACartInTransaction: async function (userId) {
        const session = await mongoose.startSession();
        session.startTransaction();
        try {
            const cart = await cartModel
                .findOne({ user: userId })
                .session(session);
            if (!cart || !cart.cartItems || cart.cartItems.length === 0) {
                throw new Error("gio hang trong");
            }
            const merged = cart.cartItems.map((c) => ({
                product: String(c.product),
                quantity: c.quantity,
            }));

            const reservation = await module.exports.createReservationFromItems(
                userId,
                merged,
                session
            );

            cart.cartItems = [];
            await cart.save({ session });

            await session.commitTransaction();
            return reservation;
        } catch (e) {
            await session.abortTransaction();
            throw e;
        } finally {
            session.endSession();
        }
    },

    /** Không dùng transaction theo yêu cầu */
    cancelReserve: async function (userId, reservationId) {
        const resv = await reservationModel.findOne({
            _id: reservationId,
            user: userId,
            status: "actived",
        });
        if (!resv) {
            return null;
        }
        for (const item of resv.items) {
            await inventoryModel.findOneAndUpdate(
                { product: item.product },
                { $inc: { reserved: -item.quantity } }
            );
        }
        resv.status = "cancelled";
        await resv.save();
        return resv;
    },
};
