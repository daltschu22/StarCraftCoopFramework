-- Fade every channel's opacity together. RGB values stay unpremultiplied.
return function(rgb, opacity)
    return (rgb << 8) | clamp(opacity, 0, 255)
end
