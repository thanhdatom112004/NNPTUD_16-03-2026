var express = require("express");
var router = express.Router();
let { checkLogin } = require("../utils/authHandler");
let reservationController = require("../controllers/reservations");

router.get("/reservations", checkLogin, async function (req, res) {
    try {
        const list = await reservationController.getAllByUser(req.userId);
        res.send(list);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

router.get("/reservations/:id", checkLogin, async function (req, res) {
    try {
        const one = await reservationController.getOneByUser(
            req.userId,
            req.params.id
        );
        if (!one) {
            res.status(404).send({ message: "khong tim thay reservation" });
            return;
        }
        res.send(one);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

router.post("/reserveACart", checkLogin, async function (req, res) {
    try {
        const reservation =
            await reservationController.reserveACartInTransaction(req.userId);
        const populated = await reservationController.getOneByUser(
            req.userId,
            reservation._id
        );
        res.send(populated);
    } catch (err) {
        res.status(400).send({ message: err.message });
    }
});

router.post("/reserveItems", checkLogin, async function (req, res) {
    try {
        const reservation =
            await reservationController.reserveItemsInTransaction(
                req.userId,
                req.body
            );
        const populated = await reservationController.getOneByUser(
            req.userId,
            reservation._id
        );
        res.send(populated);
    } catch (err) {
        res.status(400).send({ message: err.message });
    }
});

router.post("/cancelReserve/:id", checkLogin, async function (req, res) {
    try {
        const updated = await reservationController.cancelReserve(
            req.userId,
            req.params.id
        );
        if (!updated) {
            res.status(404).send({
                message: "khong tim thay reservation hoac da het hieu luc",
            });
            return;
        }
        res.send(updated);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

module.exports = router;
