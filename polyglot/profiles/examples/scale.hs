-- @mosaic checked-integer.v0.1
-- @mosaic evaluation strict-left-to-right
scale :: Int32 -> Int32
-- @mosaic effects none
scale x =
    (mosaic_mul x (2))
