-- Qo'lda kiritilgan (oldingi) qarzlar: avtomatik qayta hisoblash ularni o'zgartirmaydi
ALTER TABLE payment_obligations ADD COLUMN manual INTEGER NOT NULL DEFAULT 0;
