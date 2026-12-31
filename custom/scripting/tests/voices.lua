-- Three timed captions. The checker generates silent WAVs. The same
-- timing works with author-supplied speech at different sample rates.
local lines = {
    {"start.wav", "We have a signal.", nil},
    {"turn.wav", "Turn the receiver to the north.", 2},
    {"finish.wav", "Signal received.", nil}
}
local next_frame, index, cue = 20, 0, nil
return function(f, g, ui)
    if f==10 then g.sound(165,256,448) end
    -- Overlap two clips, cancel just one, then replay it. Leave a final
    -- clip in progress when the isolated game stops at frame 480.
    if f==400 then
        ui.sound("start.wav",50)
        ui.sound("finish.wav",50)
    elseif f==405 then
        ui.stop_sound("start.wav")
    elseif f==410 or f==474 then
        ui.sound("start.wav",50)
    end
    if f==next_frame then
        index=index+1
        cue=lines[index]
        if cue then
            ui.only(cue[3])
            ui.sound(cue[1], 80)
            next_frame=f+ui.sound_frames(cue[1])
        end
    end
    if cue then
        ui.only(cue[3])
        ui.text_box(24,80,340,24,0xffffffff,cue[2],"left")
        if index==2 and f==next_frame-5 then
            ui.stop_sound(cue[1])
            next_frame=f+1
        end
    end
    if index==4 then
        g.set_minerals(1,index-1)
        g.set_minerals(2,next_frame)
    end
end
